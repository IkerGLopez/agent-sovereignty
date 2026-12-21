# Agent Sovereignty — Project Plan

| Field | Value |
| --- | --- |
| Document | `plan.md` — operational source of reference for the build |
| Project | Agent Sovereignty |
| Challenge | Open Agentic Web Challenge (inaugural edition, 2026–2027) |
| Submission deadline | 2027-01-11 17:00 CET (2027-01-11 08:00 PST / 16:00 UTC) |
| Judging window | 2027-01-11 19:00 CET through 2027-01-19 02:00 CET |
| Effective budget | ≈70–90 hours between 2026-12-15 and 2027-01-11, holiday period included |
| Governing document | `constitution.md` (**v1.1** — amended in parallel to record the chosen deployment platform (`[P1]`) and the storage-binding boundary of the single backend (`[D7]`); originally v1, ratified 2026-12-15) |
| Branch | `docs/initial-plan` |
| Status | Draft for owner review, revision 5 (revision 4 plus the owner's eight decisions of 2026-12-15, applied to the register in 6.11), revised in place for four further owner decisions: `@biscuit-auth/biscuit-wasm` is **authorised by the owner and not installed yet** (installation happens when the T-009 spike runs); a new approved decision **`[D7]`** makes Cloudflare D1 a bounded storage binding of the single backend; budget enforcement gains requirement **`NFR-13`**, invariant **`INV-27`** and two tests; and `constitution.md` is now **v1.1**. Status of the register: `[D7]`, `[P1]`, `[P2]`, `[P4]`, `[P5]`, `[P7]` **approved**; `[P3]`, `[P6]`, `[P8]` **approved conditional** on a compatibility test, a viability spike and a no-implicit-permission invariant respectively; **`[P9]` proposed, not approved**; the P0 MVP is **70.0 h** (the five items of new work funded by S-w and S-x of 6.7.2, plus the `NFR-13`/`INV-27` budget enforcement funded by S-y of 6.7.2, back at the owner's 70.0 h ceiling) |

> **Evidence notice.** Nothing is measured yet. No run of this project has happened: no
> proof of concept, no test, no benchmark, no deployment probe. Every result, metric or
> score in this document is either a plan, a target, or an observation of the *upstream
> reference runtime* obtained by reading its source and cited as `[O#]`. Nothing here is a
> measurement of Agent Sovereignty. `[H#]` marks a technical hypothesis that is unproven and
> must be tested; `[G#]` marks a guarantee that the threat model declares and that is **not
> yet demonstrated**; `[L#]` marks a stated limit of a guarantee. Sections 6.8, 6.9 and 6.13
> mark explicitly what does not exist yet.

**Source abbreviations used throughout this plan**

| Tag | Source |
| --- | --- |
| `[HACK §…]` | `hackathon.md` (official challenge summary; section named in each citation) |
| `[RULES]` | https://cognizant-agenticweb.devpost.com/rules (sections 3–6 as summarised in `[HACK]`) |
| `[SPEC §…]` | `docs/worldwide_agentic_web_mvp_spec.md` in `cognizant-ai-labs/agentic-web`. **Every `[SPEC §…]` citation in this plan resolves against the pinned baseline commit `fd872b9221aeb8ff762b75a5badbf84b23c133cc`** (2026-11-10T15:50:31Z; the blob declares `MVP Profile 0.2 \| 6 November 2026 \| Cognizant AI Lab` — the state at the opening of submissions). Blob URL form: `https://github.com/cognizant-ai-labs/agentic-web/blob/fd872b9221aeb8ff762b75a5badbf84b23c133cc/docs/worldwide_agentic_web_mvp_spec.md`. Not vendored in this repository; see 6.2.7 and `[P4]` (approved) |
| `[RT file]` | `skills/agentify-website/runtime/<file>` in `cognizant-ai-labs/agentic-web` (Apache-2.0), observed by source reading |
| `[RT README]` | `skills/agentify-website/runtime/README.md` |
| `[RT SKILL §8]` | `skills/agentify-website/SKILL.md` §8 (documents the confirmation gap) |
| `[CONST §2.N]` | `constitution.md` §2, principle Roman numeral N |
| `[PROMPT §…]` | `prompt-inicial.md` |
| `[D#]` | Approved decision, section 6.11.1 |
| `[P#]` | Decision register tag, section 6.11: `[P1]`, `[P2]`, `[P4]`, `[P5]`, `[P7]` are **approved** (6.11.1); `[P3]`, `[P6]`, `[P8]` are **approved conditional** on a named test, spike or invariant (6.11.2); `[P9]` is **proposed** (6.11.3). The `[P#]` prefix is kept so existing citations stay stable; the status is the register's |
| `[O#]` | Observation verified by source reading: the reference runtime (`[O1]`–`[O9]`), or a hosting/specification source recorded from the owner's reading (`[O11]`–`[O14]`, not re-verified locally) (register in 6.11.4) |
| `[H#]` | Technical hypothesis, unproven, to be tested (register in 6.11.4) |
| `[G#]` | Guarantee declared by the threat model — **none is demonstrated yet** (6.6.3) |
| `[L#]` | Stated limit of a guarantee (6.6.3) |
| `[INV-#]` | Invariant that the core contracts must preserve (6.4.5) |
| `REV-*` `CRY-*` `LLM-*` `RCP-*` `MED-*` | Requirement families added in 6.2.9: revocation semantics, cryptographic trust and delegation, information flow through models, receipts, mediation and interception |

---

## 6.1 Project Overview

### 6.1.1 Problem

Agents owned by different web origins are starting to cooperate through the browser: one
site's agent delegates a sub-task to another site's agent, and data crosses an origin
boundary on the way. Existing consent surfaces answer "may this site talk to that site?"
at origin granularity. They do not answer the questions that actually decide whether a
person keeps control: *which field*, *from whom to whom*, *with what authority*, *may that
authority be narrowed before it is forwarded*, and *can it be taken back*. Neither the
Open Agentic Web profile nor its reference runtime enforces these (observed in
`[RT kernel.js]` `validateNetwork()`, which checks only graph shape; `[RT engine.js]`
`runTurn()` hardcodes per-turn budgets; `[RT remote.js]` parses manifests tolerantly; peer
policy is origin-granular via `allowed_peers` / `peer_policy.*`).

### 6.1.2 Objectives

| # | Objective | Verifiable outcome |
| --- | --- | --- |
| O1 | Pass the Stage 1 binary conformance gate | A published, publicly reachable three-origin site that passes the official scripts plus our own conformance checks |
| O2 | Deliver a deterministic, security-core library independent of the demo (`[CONST §2.II]`) | Core imports no OAW, scenario, DOM or network module; enforced by an automated dependency check |
| O3 | Enforce deny-by-default disclosure of labelled fields across origin boundaries | Positive and negative automated tests on real cross-origin turns |
| O4 | Make authority attenuate only, and revocation fail closed | Property-based tests on the attenuation operator plus adversarial peer tests |
| O5 | Give every decision a verifiable provenance receipt | Ed25519 receipts verifiable in the browser and independently in the MCP backend |
| O6 | Make the difference from a field allowlist perceivable in two minutes | Demo scenario whose observable behaviour is impossible under a plain per-field allowlist |

### 6.1.3 Scope

In scope: three independent origins (sovereign personal-data wallet at origin A, relocation
service with an MCP backend at origin B, transport company at origin C — domain approved in
`[P5]`); a browser ESM runtime per origin with our layer attached through the reachable
instance surface and a `window.fetch` catch-all, **not** by editing runtime modules
(`[D3]`, conditional on the Phase 0 proof of concept — see 6.4.12); a pure-JavaScript
security core (`[D2]`); a threat model, invariants and core contracts written before any
mechanism (6.7); one MCP peer that independently validates attenuated authorizations
(`[D4]`); a flow/decision inspection interface at origin A; an opaque-reference vault so
labelled values never enter a model context (6.2.9 `LLM-*`); a reproducible security
benchmark against a comparable baseline; the public deliverables of 6.12.

### 6.1.4 Constraints

- Hard deadline 2027-01-11 17:00 CET; ≈70–90 effective hours; no substantive changes after
  the deadline `[HACK §Restrictions]`.
- Per-turn budgets are hardcoded in `[RT engine.js]` `runTurn()` and are not configurable
  by us: `maxRemoteCalls: 4`, `maxCallsPerPeer: 1`, `maxAgentCalls: 24`, `deadline: 90_000`,
  `RemoteRegistry({maxDepth: 5})`, `maxConcurrency: 4`, `callerMaxSteps()` default 12. Only
  `max_steps` and `llm_config` are declarative per network. The demo scenario must fit.
- `coded_tools` cannot host the policy engine: isolated Web Worker, no network, no DOM, no
  imports, 15 s timeout, one bundle per manifest.
- Node.js 22+ for the reference scripts; pnpm is the only authorised package manager; any
  new dependency needs explicit owner authorisation `[CONST §3]` `[D5]` (the `[P6]`
  `@biscuit-auth/biscuit-wasm` dependency is **authorised by the owner and not installed yet** —
  installation happens when the T-009 spike task runs).
- No official conformance validator exists yet; one is announced for before the deadline
  and must not be assumed.
- Environment observed: Node v22.23.1, pnpm 12.21.0, npm 10.9.8, Git 2.43.0, Python 3.12.3;
  repository local, no remote; `main` is the integration branch.
- The reference runtime's internal edges are ESM named import bindings and its outbound
  calls are bare global `fetch` invocations (`[O1]`, `[O5]`). Mediation therefore has to use
  the writable instance surface and a `window.fetch` catch-all; whether that is sufficient is
  a hypothesis (`[H1]`–`[H3]`) to be settled by the Phase 0 proof of concept (T-004) before
  any core work.

### 6.1.5 Success criteria

1. Stage 1: all three origins pass `build_network.mjs --check`, `check_partner.mjs`, the
   runtime's own `validateNetwork()` and our manifest/CORS probes (CON-01…CON-11).
2. Mediation is demonstrated by an executable proof of concept before core work: requests,
   responses, actions and consent are mediated with zero edits to the original runtime
   modules, or the fallback ladder of 6.4.12 is invoked, the work stops at gate G0 and `[D3]`
   is revised with the owner before anything else proceeds.
3. Every declared guarantee `[G#]` in 6.6.3 has at least one passing positive and one passing
   negative automated test `[CONST §2.VIII]`, and the traceability matrix of 6.8.8 has no
   unexplained gap.
4. The core is meaningful with no page around it: a Node-only test run exercises label
   algebra, attenuation, revocation and receipts without the browser or the scenario.
5. The baseline-vs-layer differential benchmark exists, runs both arms in comparable
   configurations (same model, same scenario, same network artifacts, same budgets) and
   reports whatever it finds, not what we hoped for.
6. All deliverables of 6.12 exist, are public and free of access barriers through the
   judging window, and the video is under two minutes with the participant's own narration.

### 6.1.6 Explicitly out of scope

- Publishing or distributing the core as a public SDK (`npm publish`, registry
  infrastructure, premature API generalisation) — deferred `[CONST §1]` `[D1]`.
- Any backend other than the single MCP peer plus the publisher-funded inference proxy of
  `[P2]`: no authorization server, no user accounts, no mobile app, and no database of
  authorization or personal data `[CONST §1]`. **The D1 tension recorded at revision 5 is
  resolved by the owner: `[D7]`.** The abuse-control stack of `[P2]`/`[P9]` needs an **atomic**
  global daily counter, and a counter of that kind cannot live in Cloudflare KV (`[O12]`:
  eventually consistent, "up to 60 seconds or more" propagation, one write per second per
  key). The owner has approved **Cloudflare D1 as a storage binding of the existing single
  backend — not a second backend — scoped exclusively to consumption control, budget
  enforcement and abuse prevention** (`[D7]`, 6.11.1): it holds the proxy's counters and its
  budget reservation ledger and **never** personal data, authorizations, credentials or
  conversations (6.3.6). **How the constitution records it:** `constitution.md` is now **v1.1**,
  amended in parallel to record the chosen deployment platform (`[P1]`) and the
  storage-binding boundary of the single backend; this plan cites that boundary and does not
  amend the constitution (`[CONST §5]`). **The contrast is deliberate:** the durable
  write-nonce replay store of `REV-09` arm (i) is a **different** use — replay prevention, not
  consumption control — and remains out of P0 by S-k (`[L21]`); **`[D7]` does not authorize
  it**.
- Any guarantee about what an untrusted recipient does after it receives cleartext data, and
  any channel outside the mediation perimeter `[CONST §2.VIII]`.
- Prompt-injection immunity, an LLM-based classifier, or a jailbreak detector
  `[CONST §1]` `[CONST §2.III]`.
- Forking or patching the reference runtime internals `[D3]` (conditional on T-004, see
  6.4.12).
- Any claim of implicit-flow freedom, control-flow integrity, or detection of a value
  paraphrased or re-derived in free text (6.6.3 `[L7]`, `[L13]`).
- Global immediate revocation for a disconnected verifier (`[L8]`).
- Any claim that a receipt proves a decision was correct (`[L10]`, `RCP-05`).
- Zero-knowledge proofs, an SDK publication, Otari integration, and a global graph renderer
  for the inspector (6.7.2 scope simplifications).
- A vector database, multi-agent orchestration framework, or any UI framework beyond what
  the scenario requires `[PROMPT §4]`.
- Any third-party asset without a licence compatible with public distribution.

---

## 6.2 Requirements

Each requirement carries a unique identifier, its source, an acceptance criterion and a
planned test. Requirements are *confirmations*; recommendations and our own engineering
decisions are marked as such. No acceptance criterion below has been demonstrated yet.

### 6.2.1 Conformance requirements (specification gate — `[CONST §2.I]`)

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| CON-01 | Publish `agent-manifest.json` at each site base, retrievable with CORS | `[HACK §Technical Requirements]` bullets 1, 5; `[RT remote.js]` `fetchManifest` | HTTP 200, JSON-parsable, `Access-Control-Allow-Origin` present, from every one of the three origins | `CT-MAN-01` (live HTTP probe ×3), `CT-MAN-02` (local ESM manifest parse) |
| CON-02 | Publish a resolved declarative JSON network definition compatible with the Neuro SAN data model at the conventional `<network>.network.json` | `[HACK §Technical Requirements]` bullet 1; `[SPEC]` network artifact clause (convention, not an interop requirement) | `build_network.mjs --check` exits 0 on each network; no unresolved server-local includes or environment substitutions in the published file | `CT-NET-01` (`build_network.mjs --check`), `CT-NET-02` (grep for `include`/`${` in published artifacts) |
| CON-03 | Publish `links.json` with `version: 1` and `networks[<network name>][<symbolic ref>] -> peer URL`, and use symbolic refs from the network artifact | `[HACK §Technical Requirements]` bullet 1; `[SPEC]` peer-link metadata clause | `links.json` parses, `version === 1`, every symbolic ref used by a network resolves to a peer URL on a distinct origin | `CT-LINK-01` (schema + resolution check), `CT-LINK-02` (origin-distinctness assertion) |
| CON-04 | Ship a browser-compatible ESM runtime per site in `<site>/runtime/`, copied from the official bundle, keeping Apache-2.0 attribution | `[HACK §Functional Requirements]`; `[RT README]`; `[D3]` | Each origin loads its own bundle over HTTPS with no console error; NOTICE/LICENSE attribution retained in the published repo | `CT-RT-01` (headless load of each origin, zero runtime error), `CT-RT-02` (licence file presence) |
| CON-05 | Every published network passes the runtime's own graph validation | `[RT kernel.js]` `validateNetwork()` (tools present and non-empty; every agent has a `name`; a valid front man exists; every tool reference classifies) | `validateNetwork()` returns valid for all three networks on the delivered artifacts | `CT-NET-03` (validateNetwork harness per network) |
| CON-06 | Serve public artifacts over HTTPS with CORS; no mixed content | `[HACK §Technical Requirements]` bullet 5 | Every artifact URL is HTTPS with CORS headers; zero mixed-content or CORS errors in browser console | `CT-SEC-01` (header probe ×3), `E2E-SCN-01` console assertion |
| CON-07 | Declare explicit peer policy and obtain consent at third-party boundaries | `[HACK §Technical Requirements]` bullet 5; `[RT]` `allowed_peers`, `peer_policy.mode`, `peer_policy.deny_origins`, `web_policy.*` | Each manifest declares its allowed peers; a cross-origin call without consent does not proceed; a denied origin is refused | `IT-PEER-01`, `IT-PEER-02`, `E2E-SCN-04` |
| CON-08 | Declare model inference configuration in the artifacts; publish no credential | `[HACK §Technical Requirements]` bullets 4, 6; `[HACK §Restrictions]`; `[P2]` (approved) | `llm_config` present and valid per network; repository and published artifacts contain no key, token or secret; **no API key in the client, ever** — the inference call goes through the publisher-funded Cloudflare Function, which reads the provider key from an encrypted binding on `context.env` only | `CT-MAN-03`, `SEC-SECRET-01` (pattern scan over published artifacts and repo), `IT-PROXY-02` |
| CON-09 | If an `actions` block is used: `actions.version === 1`, `actions.bridge === "./bridge/action-bridge.html"`, same-origin `actions.module` / `actions.modules` exporting `registerActions(actions)`, transport `postMessage` protocol `nsdeploy-actions-v1` transferring a `MessagePort` | `[RT]` actions contract; `[SPEC §3.1]` (write/irreversible confirmation, quoted in 6.6.4) | Only if the final build ships actions: schema check plus a browser round-trip on the declared protocol; if no actions block is shipped, requirement is met by N/A declaration in the README | `CT-ACT-01` (schema check), `IT-ACT-02` (protocol round-trip, conditional) |
| CON-10 | Unknown manifest and network fields must not be rejected by any consumer | Observed: `[RT remote.js]` `fetchManifest` does `JSON.parse` and ignores unknown keys; `[RT hocon.js]` tolerant. `[SPEC §1]` conformance is by public artifacts and observable behaviour | Adding an unknown top-level key to a manifest and to a network definition leaves the site working and `validateNetwork()` unchanged | `CT-TOL-01` (unknown-key injection, manifest), `CT-TOL-02` (unknown-key injection, network) |
| CON-11 | Provide a user-facing and an agent-facing way to invoke each network from the website | `[HACK §Functional Requirements]` bullet 1; `[HACK §Technical Requirements]` bullet 2 | A person can start the task from the page; an agent (peer or scripted caller) can invoke the network via `links.json` + manifest; both produce a turn trace | `E2E-SCN-01`, `IT-PEER-03` |
| CON-12 | English throughout; no unlicensed third-party material; respect third-party IP | `[HACK §Restrictions]`; `[HACK §Official Rules]` | Submission text, UI and artifacts are English; every third-party asset and dependency carries a licence recorded in the repo | `SUB-12-01` (checklist walkthrough; manual) |

### 6.2.2 Functional requirements — security core

The decision set is fixed by the brief: `allow`, `deny`, `redact`, `require_consent`,
`require_proof`.

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| CORE-01 | The core returns exactly one of the five decisions for every disclosure or action request: `allow`, `deny`, `redact`, `require_consent`, `require_proof` | `[CONST §2.III]`; brief requirement set | Exhaustive test: every request yields exactly one of the five; no sixth value; no `undefined` | `UT-DEC-01` |
| CORE-02 | Labels form an algebra with join and meet, and label a value; a derived value carries the join of its inputs | `[CONST §2.IV]`; prior art: Denning information-flow lattice; CaMeL (arXiv 2503.18813), Fides (arXiv 2505.23643) | Join is associative, commutative, idempotent; meet is the greatest lower bound; derived values never carry a label below the join of contributors | `PT-LABEL-01…04` (property tests) |
| CORE-03 | Policy evaluation is a pure deterministic function of declared policy, observed labels, destination identity and request context — no I/O, no clock-dependent branching, no model call. It is split into a **synchronous, deterministic `mediate()`** that returns the decision and a **separate asynchronous** receipt step that never blocks or alters that decision (`RCP-01`) | `[CONST §2.III]` | Same inputs produce a byte-identical **decision record** (decision, reason code, labels involved, mediation request digest) across 1000 repeats and across two processes. The signed receipt is excluded from this claim because it carries a timestamp and signature; its own determinism is defined separately (canonical form over the same decision record) | `UT-DEC-02` (determinism of `mediate()`), `UT-DEC-04` (example-based decision stability, was `PT-DEC-03`) |
| CORE-04 | Attenuation narrows authority: the delegated authorization's allowed set is a subset of the grantor's, and narrows are irreversible across hops | `[CONST §2.IV]` | Property: for any delegation chain, effective permissions ⊆ grantor permissions; attempting to widen returns `deny`; no composition restores a removed right | `PT-ATT-01…03` |
| CORE-05 | **Signature-chain validity and current status at time T are two different predicates** (the standards' *verification* vs *validation*). Chain validity is verified offline with no network call; current status is checked against the signed revocation list published by the issuing origin, fail-closed on unknown state. See `REV-01`…`REV-09`, the into-plan proposal in 6.6.9 and `[L8]` | `[CONST §2.V]`; `[D2]`; `draft-ietf-oauth-status-list`; W3C Bitstring Status List | A chain that verifies cryptographically but whose status is revoked is refused; a chain with fresh status but an invalid signature is refused; an unreachable, expired, `ttl`-less, rolled-back or badly signed status source yields `deny`; offline chain verification performs no network call and is bounded by expiry | `UT-REV-01`, `UT-REV-04`, `IT-REV-03`, `IT-REV-05`, `UT-REV-06`, `UT-REV-07`, `UT-REV-08` |
| CORE-06 | Every decision produces an audit record carrying provenance: decision, request digest, policy identity/version, labels involved (by name, never value), attenuation chain, issuer, timestamp. Signing is **asynchronous and off the decision path**: enforcement never depends on signing success, and a signing failure leaves the decision enforced with the audit record marked unsigned and a reason. An authorization that must be *verifiable by a peer* is a different case and fails closed if the token cannot be produced or verified (`RCP-01`, `RCP-02`). Receipts obey `RCP-03`…`RCP-05` | `[CONST §2.VII]`; `[CONST §2.VIII]` | Receipt verifies with Ed25519 in the browser and in the MCP backend; a receipt for `deny` exists too; a tampered receipt fails verification; an injected signing failure still enforces the decision and marks the record unsigned with a reason; no receipt commits to a low-entropy value | `UT-RCP-01…03`, `IT-RCP-04`, `UT-RCP-06`, `UT-RCP-05` |
| CORE-07 | `redact` removes exactly the protected fields and produces a redacted value the caller may forward | `[CONST §2.IV]`, `[CONST §2.VI]` | Redacted output contains no protected value; unlabelled fields pass intact; the redaction is recorded in the receipt | `UT-RED-01`, `SEC-RED-02` |
| CORE-08 | `require_proof` demands a verifiable proof (authorization or receipt) before proceeding, and refuses when absent or invalid | `[CONST §2.V]`, `[CONST §2.VII]` | Missing proof → refusal; invalid signature → refusal; valid proof → proceeds and cites the proof identity | `UT-PRF-01`, `IT-PRF-02` |
| CORE-09 | Deny by default: an allow rule enumerates what may pass; an unmatched request is `deny`, never `allow` | `[CONST §2.IV]` | Empty policy denies everything; unmatched label/hop denies; no wildcard syntax exists (`"*"` is a literal field name — observed in the runtime's `allow.*.sly_data` rules) | `UT-POL-01`, `UT-POL-02` |
| CORE-10 | The core is agnostic to scenario and to OAW: it imports no scenario type, vocabulary, page or runtime module | `[CONST §2.II]` | Import/dependency graph of `core/` contains no reference to `adapters/`, `scenario/`, `runtime/` or DOM globals | `SEC-AGN-01` (dependency check) |

### 6.2.3 Security requirements (constitution principles)

| ID | Requirement (principle) | Acceptance criterion | Planned test |
| --- | --- | --- | --- |
| SEC-01 | `[CONST §2.I]` A security feature that breaks the manifest, the network artifact, the CORS contract or turn behaviour does not ship | Conformance suite (CT-*) green on every candidate that contains the layer | `CT-ALL-01` gate in the verification command |
| SEC-02 | `[CONST §2.II]` The core does not know the demo | `SEC-AGN-01` passes and the core suite runs headless in Node with the scenario directory absent | `SEC-AGN-01` |
| SEC-03 | `[CONST §2.III]` Enforcement is deterministic; the model cannot widen a permission; no decision depends on model self-report | A model instructed (in a hostile test) to ignore policy still cannot obtain a labelled field or a widened permission | `ADV-MODEL-01`, `E2E-SCN-06` |
| SEC-04 | `[CONST §2.IV]` Deny-by-default disclosure of labelled fields across every origin boundary | Positive: allowed field crosses and is recorded. Negative: a labelled field not in an allow rule does not appear in the destination payload, DOM, storage or network tab | `UT-POL-01`, `E2E-SCN-02`, `IT-FLOW-01` |
| SEC-05 | `[CONST §2.IV]` Monotonic attenuation of delegated authority | Property tests over generated delegation chains; no widening path found; an attempted widening is refused and receipted | `PT-ATT-01…03`, `ADV-PEER-01` |
| SEC-06 | `[CONST §2.V]` Complete mediation: one effective control point; no alternate route inside the controlled perimeter skips policy | Request payloads on both the intra-network (`kind:"agent"`) and cross-origin (`kind:"remote"`) paths pass through the policy point; returned data is re-filtered on re-entry | `IT-CHOKE-01` (both paths mediated), `IT-CHOKE-02` (re-entry filtered) |
| SEC-07 | `[CONST §2.V]` Fail-closed: unparsable policy, missing label, unknown destination, adapter error → refusal | Injected faults (corrupt policy JSON, unknown label, missing peer URL, thrown adapter) all produce `deny`, never an implicit allow | `UT-FC-01`, `IT-FC-02` |
| SEC-08 | `[CONST §2.V]` The MCP backend validates the attenuated authorization independently, never trusting the client | Calling the MCP tool with a client-side "allowed" claim but no valid attenuated authorization is refused; with a valid one it succeeds | `IT-MCP-01`, `IT-MCP-02` |
| SEC-09 | `[CONST §2.VI]` Observability never discloses protected information: logs, traces, receipts, error messages, telemetry, visualizations | For a protected field, its value appears in no log line, trace entry, receipt field, error string or rendered view | `SEC-OBS-01` (grep of captured artifacts), `SEC-OBS-02` (DOM snapshot assertion), `SEC-OBS-03` (error-path leak test) |
| SEC-10 | `[CONST §2.VII]` Standard cryptography only: Ed25519 via WebCrypto or a standard implementation; no in-house algorithm; independent verifiability; a signature never proves a decision is correct | Receipt verifies independently; tampering fails; the receipt format states the decision and provenance separately from the signature | `UT-RCP-01…03`, `IT-RCP-04`, `SEC-CRYPTO-01` (no custom primitive in the dependency set) |
| SEC-11 | `[CONST §2.VIII]` Every declared guarantee has positive and negative automated tests, and its limits travel with it | Guarantee-to-test matrix in 6.6.4 fully populated; an unbacked guarantee fails the gate | `GUARANTEE-MATRIX-01` (test asserts each guarantee ID maps to ≥1 positive and ≥1 negative test) |
| SEC-12 | `[CONST §2.VIII]` Destination and arguments are shown to the user before any write or irreversible action | Because `[RT]` only confirms `effect === "irreversible" && ctx.isTop` and `[RT SKILL §8]` records the gap, our `onActionConfirm` override confirms `write` and `irreversible`; a `write` action without confirmation does not execute | `UT-ACT-01` (decision branch), `E2E-SCN-05` (browser shows destination + arguments before the write) |
| SEC-13 | `[CONST §2.IX]` One coherent change per dedicated branch; nothing written to `main`; merge only after explicit approval of that branch and version | Each change appears as its own branch/commit with evidence; `main` untouched during work | `SUB-13-01` (per-branch review evidence recorded at merge time; manual) |

`[CONST §2.IV]` coverage also includes "authority only attenuates across origin boundaries,
where the receiving peer has no enforcement power over the sender's policy": satisfied by
SEC-05 and verified by `ADV-PEER-01` (a hostile peer that ignores its own rules is still
refused data by the sender's policy point).

### 6.2.4 Non-functional requirements

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| NFR-01 | The demonstrated turn fits the runtime's hardcoded budgets: ≤4 remote calls, ≤1 call per peer, ≤90 s, depth ≤5, concurrency ≤4 | `[RT engine.js]` `runTurn()`, `RemoteRegistry` | A recorded turn shows ≤4 remote calls, 1 per peer, completes inside 90 s, and every cross-origin hop is visible in the trace | `E2E-SCN-01` (asserts counts from the trace) |
| NFR-02 | Enforcement is browser-side; the only server-side enforcement is the MCP peer's independent validation | `[CONST §5]`; `[D4]` | No authorization decision exists outside the browser core and the MCP validator | `SEC-ARCH-01` (review + module inventory) |
| NFR-03 | pnpm only; every new dependency requires the owner's explicit authorisation | `[CONST §3]` `[D5]` | Dependency list is a subset of the authorised set; each entry has an authorisation record. **Authorised and deferred to the task:** `@biscuit-auth/biscuit-wasm` is a **new dependency** proposed by `[P6]` (approved conditional on the T-009 spike); the owner has **authorised** it under `[D5]` and `[CONST §3]`, and it is **not installed yet** — the install, the lockfile entry and any bundle import happen when the T-009 spike task runs, not now | `SUB-NFR-03` (manual, recorded in the decision log) |
| NFR-04 | Reproducible from a clean clone: documented Node 22+, pnpm version, install and test commands | `[HACK §Deliverables]` recommended repository | A fresh clone runs install + conformance + tests following only the README | `CT-REPRO-01` (clean-clone run, `mktemp -d` outside the worktree) |
| NFR-05 | No secret in the repository or published artifacts | `[HACK §Restrictions]` | Secret pattern scan clean; `.env` ignored | `SEC-SECRET-01` |
| NFR-06 | Free public access with no access barriers through the judging window; no substantive change after the deadline. The hosting is Cloudflare's free plan `[P1]`: three Pages projects (each served at `<project>.pages.dev`, so three distinct origins and no custom domain) and Cloudflare Pages Functions for the single MCP backend | `[HACK §Restrictions]`, `[HACK §Submission Instructions]`; `[P1]`, `[O11]` | Artifacts reachable without account, payment or geo-block during 2027-01-11 → 2027-01-19; artifact digests frozen at submission; no configured limit hit during the window | `SUB-FREEZE-01` (digest list recorded; reachability probe) |
| NFR-07 | **Offline chain verification**: an attenuated authorization's signature chain verifies with no network call. A separate fail-closed status step consults the issuing origin's revocation list; a disconnected verifier is bounded by the capability's expiry (`REV-01`, `REV-06`, `[L8]`) | `[D2]`, `[CONST §2.IV]` | Chain verification works with the network disabled and makes no fetch; the status step with the network disabled yields `deny` | `IT-REV-03` (offline chain), `IT-REV-05` (status unavailable → deny) |
| NFR-08 | The full local verification suite runs with no network access beyond the chosen model provider | `[CONST §4]` | `pnpm test` (core + adapters + adversarial) passes offline; model-dependent E2E is a separate, clearly named command | `CT-SUITE-01` |
| NFR-09 | Policy evaluation is synchronous (`mediate()`) and adds no remote call; the asynchronous receipt step adds no remote call either and never blocks or alters the decision (`RCP-01`) | `[RT engine.js]` budget analysis; `RCP-01` | Trace shows no additional remote call attributable to the layer; an injected slow or failing signer changes neither the decision nor the turn outcome | `E2E-SCN-01` (call-count assertion), `UT-RCP-06` |
| NFR-10 | English technical artifacts (code, identifiers, docs), as agreed | `[PROMPT §10]`; `[HACK §Restrictions]` | Submission text and repo docs are English | `SUB-12-01` |
| NFR-11 | **Publisher-funded inference is bounded before it is spent** `[P2]`: a signed short-lived session token issued on page load; hard caps (max **400** output tokens, max **16,000** input tokens, max **8** turns and **6** tool calls per session), a per-IP application counter, and an **atomic global daily counter checked before every provider call**; a kill-switch flag; and the provider-side prepaid budget as the last backstop | `[P2]`, `[P9]` (proposed budget), `[CONST §2.V]` | Every cap refuses **before** any provider call is made; a request over any cap costs nothing; with the kill switch on, or the daily counter at its limit, no provider call is made at all; the provider key exists only on `context.env` in the Function | `UT-PROXY-01` (each cap, per-IP counter, daily counter, kill switch), `IT-PROXY-02` (no key in any client bundle; refusal makes no provider call) |
| NFR-12 | **The Free-plan quotas are treated as hard design constraints** (`[O11]`, `[O13]`): Pages Functions count against the Workers quota — Free: 100,000 requests/day, 10 ms CPU per invocation, 50 subrequests per invocation; WAF rate limiting on Free is one rule with a 10-second window, a counter that lags a few seconds and is per data centre; Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan | `[P1]`, `[O11]`, `[O13]` | A recorded turn shows its Pages Function invocation count, subrequest count and the work done inside the 10 ms CPU budget; the daily provider cap sits well below the Free quota; no design element assumes a Durable Object, a cross-location limiter or a paid-plan feature | `SUB-QUOTA-01` (invocation/subrequest count from the recorded trace plus the dashboard usage read after the E2E run; the CPU limit is reported, not assumed) |
| NFR-13 | **Budget enforcement is atomic, pre-call, fail-closed and cost-aware** (`[P2]`, `[D7]`, invariant `INV-27`): the check and the reservation happen **atomically before the provider call**, so two concurrent requests cannot both pass on a stale counter; if the counter cannot be read or updated the provider call is **refused, not attempted** (fail-closed); and the reservation is computed from the **maximum cost of the request** — the worst-case token price of that request (the maximum admitted input plus the output cap) — not only from the number of calls, and is **released or reconciled** against the provider's reported usage | `[P2]` (approved), `[P9]` (proposed budget), `[D7]`, `[CONST §2.V]`; `NFR-11` | A parallel batch of requests against the same budget never exceeds the cap and every request that would breach it makes **no** provider call; an unreadable or unwritable counter refuses the call and no provider call is attempted; the reserved amount equals the worst-case cost of that request and the difference against the provider's reported usage is released back to the budget | `UT-BUDGET-01` (worst-case-cost reservation, release/reconciliation, counter unreadable or unwritable → refusal with zero provider calls), `IT-BUDGET-02` (concurrency: parallel requests against one budget, cap never exceeded, no breaching request executed) |

### 6.2.5 Business rules

| ID | Rule | Source | Acceptance criterion |
| --- | --- | --- | --- |
| BR-01 | Submission before 2027-01-11 17:00 CET; a saved draft is not a submission | `[HACK §Submission Instructions]` | Submitted before the deadline with confirmation captured |
| BR-02 | P0 scope must fit inside 70–90 effective hours; P1/P2 are beyond that budget | `[PROMPT §8]`, brief | P0 MVP total ≤ 90 h (sum in 6.7.3: 70.0 h of tasks + 7.0 h contingency reserve + 4.0 h reserved review = 81.0 h committed, 9.0 h of headroom left in the window) |
| BR-03 | Unlicensed third-party material is not used; entrants retain ownership | `[HACK §Official Rules]` | Every asset and dependency has a recorded licence |
| BR-04 | Otari account email and feedback are required only if Otari is used | `[HACK §Deliverables]` | Either Otari is used and both are submitted, or Otari is not used and the field is left empty |
| BR-05 | No substantive change after the deadline; only narrowly authorised corrections | `[HACK §Restrictions]` | Frozen artifact digests; post-submission changes limited to documented corrections |
| BR-06 | Judges must reach every deliverable free of charge and without barriers during judging; no secrets in public definitions and no bypassing browser security | `[HACK §Restrictions]` | Reachability probe from a clean browser session; secret scan |

### 6.2.6 Input/output contract

| Surface | Input | Output | Constraint |
| --- | --- | --- | --- |
| A mediated disclosure request | declared policy + observed labels + destination identity + request context | one of `allow`/`deny`/`redact`/`require_consent`/`require_proof` + reason code (`mediate()`, **synchronous, deterministic**) | pure, deterministic, fail-closed, no I/O |
| A receipt/audit record | the decision record from `mediate()` | signed receipt, or an audit record marked unsigned with a reason | **asynchronous**; never blocks or alters the decision; never contains a label value, free text or a low-entropy commitment |
| A delegation | grantor authorization + requested narrowing + peer identity | attenuated authorization or refusal + audit record | narrows only; binding to recipient origin, action and purpose (`CRY-04`); expires |
| A self-describing mediator call | `MediationRequest` (operation, destination, labels, action/purpose, intent id) | `MediationResult` (decision, reason code, labels involved, intent id) | the request must be attributable to a decision; an unattributable request is refused (`MED-06`) |
| An OAW manifest | JSON (tolerant parse) | site agent network reachable | unknown fields preserved and ignored |
| An OAW network definition | JSON/HOCON per the profile | validated graph via `validateNetwork()` | tools non-empty, names present, valid front man, tool refs classify |
| `links.json` | `version: 1`, `networks[name][ref] -> URL` | peer URL | distinct origins |
| An MCP tool call | attenuated authorization + tool arguments | validated result or refusal | independent validation, fail-closed |
| Actions transport (if used) | `postMessage`, protocol `nsdeploy-actions-v1`, transferred `MessagePort` | action result | manifest `actions.version === 1`, bridge path fixed |
| A revocation list document | the issuer's signed list: `issuer`, `kid`, `serial`, `issued_at`, `next_update`, `ttl`, `entries[]` | signed list, or `deny` | verified against the pinned issuer key over RFC 8785 canonical bytes; monotonic `serial`; a `ttl` is mandatory; an error body is never a list (`REV-07`, `REV-08`) |
| A session certificate request | the session public key with one origin and one action | a short-lived, narrowly scoped certificate, or refusal | a single endpoint on the existing serverless peer; it authenticates the key, not the person (`CRY-08`, `[L20]`); **obtaining it confers no permission and no grant** — every protected operation still needs its own policy decision and its own explicit grant (`CRY-10`, `INV-26`) |
| A publisher-funded inference request | the session token issued on page load plus the conversation messages | a streamed completion, or a refusal that costs no provider call | served by a Cloudflare Pages Function that reads the provider key from `context.env` only; hard caps checked before every provider call (`NFR-11`); the check and the **worst-case-cost reservation are one atomic, fail-closed operation before the provider call** (`NFR-13`, `INV-27`); no key in the client, ever (`[P2]`); the only storage is the D1 binding of `[D7]`, scoped to consumption control, budget enforcement and abuse prevention |

### 6.2.7 Sources not verified locally (recorded, not silently resolved)

- `[SPEC]` is **not vendored** in this repository; it is referenced at its upstream path
  (`cognizant-ai-labs/agentic-web/docs/worldwide_agentic_web_mvp_spec.md`). `[HACK §Technical
  Requirements]` records that the rules refer to the specification at the opening of
  submissions. **`[P4]` is approved and the baseline is pinned** (`[O14]`): every `[SPEC §…]`
  citation resolves against `fd872b9221aeb8ff762b75a5badbf84b23c133cc` (2026-11-10T15:50:31Z,
  blob declares `MVP Profile 0.2 | 6 November 2026 | Cognizant AI Lab`), blob URL form
  `https://github.com/cognizant-ai-labs/agentic-web/blob/fd872b9221aeb8ff762b75a5badbf84b23c133cc/docs/worldwide_agentic_web_mvp_spec.md`.
  The current text is `a0ceda34e4f2e653223e13e63282abc9b60eaf7c` (2026-11-19T03:32:01Z), which
  declares `MVP Profile 0.3 | 18 November 2026` and is the commit where 0.2 became 0.3; the
  diff between the two is reported as link and typo fixes only. Clauses cited above come from
  the brief's verified context and `[HACK]`; any clause whose number could not be read is
  cited by `[HACK]` section label instead of by a spec section number. T-000 records the pin
  in `docs/spec-baseline.md` and T-051 re-checks it before submission.
- The `[SPEC]` clause that a **redirect to a different origin is treated as a new destination**
  (`MED-08`) comes from the owner's review of the specification; its section number has still
  not been read locally, so it is cited as `[SPEC]` without a number until T-000 reads it at
  the pinned baseline `fd872b92`. A pinned commit resolves *which* text a citation means; it
  does not supply a clause number nobody has read.
- The maintainer statement (repo discussion #54) that 0.2 and 0.3 are technically the same
  is recorded as a second-hand statement, not as a normative equivalence; the owner's reading
  that the diff is link and typo fixes only is consistent with it and is still not a normative
  equivalence. The baseline for our conformance claims is `fd872b92` (`[P4]`), not the
  maintainer's statement.
- No official conformance validator exists yet; the README and discussion #54 promise one
  before the deadline. The plan does not assume it (see R1).

### 6.2.8 Requirement-to-test traceability matrix

| Req | Planned test IDs | Level |
| --- | --- | --- |
| CON-01 | CT-MAN-01, CT-MAN-02 | contract |
| CON-02 | CT-NET-01, CT-NET-02 | contract |
| CON-03 | CT-LINK-01, CT-LINK-02 | contract |
| CON-04 | CT-RT-01, CT-RT-02 | contract |
| CON-05 | CT-NET-03 | contract |
| CON-06 | CT-SEC-01, E2E-SCN-01 | contract/E2E |
| CON-07 | IT-PEER-01, IT-PEER-02, E2E-SCN-04 | integration/E2E |
| CON-08 | CT-MAN-03, SEC-SECRET-01 | contract/security |
| CON-09 | CT-ACT-01, IT-ACT-02 | contract/integration |
| CON-10 | CT-TOL-01, CT-TOL-02 | contract |
| CON-11 | E2E-SCN-01, IT-PEER-03 | E2E/integration |
| CON-12 | SUB-12-01 | manual |
| CORE-01 | UT-DEC-01 | unit |
| CORE-02 | PT-LABEL-01…04 | property |
| CORE-03 | UT-DEC-02, UT-DEC-04 | unit |
| CORE-04 | PT-ATT-01…03 | property |
| CORE-05 | UT-REV-01, UT-REV-04, IT-REV-03, IT-REV-05, UT-REV-06, UT-REV-07, UT-REV-08 | unit/integration |
| CORE-06 | UT-RCP-01…03, IT-RCP-04, UT-RCP-05, UT-RCP-06 | unit/integration |
| CORE-07 | UT-RED-01, SEC-RED-02 | unit/security |
| CORE-08 | UT-PRF-01, IT-PRF-02 | unit/integration |
| CORE-09 | UT-POL-01, UT-POL-02 (example-based, was `PT-POL-02`) | unit |
| CORE-10 | SEC-AGN-01 | structural |
| REV-01…09 | UT-REV-01, UT-REV-04, UT-REV-06, UT-REV-07, UT-REV-08, UT-REV-09, IT-REV-03, IT-REV-05, IT-REV-08, IT-REV-09 | unit/integration |
| CRY-01…10 | UT-CRY-01, UT-CRY-02, PT-ATT-01…03, IT-CRY-03, IT-CRY-04, UT-CRY-05, UT-CRY-07, IT-CRY-08, UT-CRY-09, IT-CRY-10 | unit/property/integration |
| LLM-01…06 | ADV-LLM-01, UT-LLM-02, ADV-LLM-03, UT-LLM-04, SEC-LLM-05, SEC-LLM-06 | adversarial/unit/security |
| RCP-01…08 | UT-RCP-05, UT-RCP-06, IT-RCP-07, UT-RCP-08, UT-RCP-01…03, IT-RCP-04 | unit/integration |
| MED-01…09 | IT-MED-01…09, IT-CHOKE-01, IT-CHOKE-02 | integration |
| SEC-01 | CT-ALL-01 | gate |
| SEC-02 | SEC-AGN-01 | structural |
| SEC-03 | ADV-MODEL-01, E2E-SCN-06 | adversarial |
| SEC-04 | UT-POL-01, E2E-SCN-02, IT-FLOW-01 | unit/E2E/integration |
| SEC-05 | PT-ATT-01…03, ADV-PEER-01 | property/adversarial |
| SEC-06 | IT-CHOKE-01, IT-CHOKE-02 | integration |
| SEC-07 | UT-FC-01, IT-FC-02 | unit/integration |
| SEC-08 | IT-MCP-01, IT-MCP-02 | integration |
| SEC-09 | SEC-OBS-01…03 | security |
| SEC-10 | UT-RCP-01…03, IT-RCP-04, SEC-CRYPTO-01 | unit/security |
| SEC-11 | GUARANTEE-MATRIX-01 | structural |
| SEC-12 | UT-ACT-01, E2E-SCN-05 | unit/E2E |
| SEC-13 | SUB-13-01 | manual |
| NFR-01 | E2E-SCN-01 | E2E |
| NFR-02 | SEC-ARCH-01 | manual/structural |
| NFR-03 | SUB-NFR-03 | manual |
| NFR-04 | CT-REPRO-01 | contract |
| NFR-05 | SEC-SECRET-01 | security |
| NFR-06 | SUB-FREEZE-01 | manual/probe |
| NFR-07 | IT-REV-03, IT-REV-05 | integration |
| NFR-08 | CT-SUITE-01 | contract |
| NFR-09 | E2E-SCN-01 | E2E |
| NFR-10 | SUB-12-01 | manual |
| NFR-11 | UT-PROXY-01, IT-PROXY-02 | unit/integration |
| NFR-12 | SUB-QUOTA-01 | manual/probe |
| NFR-13 | UT-BUDGET-01, IT-BUDGET-02 | unit/integration |
| BR-01 | submission timestamp record | manual |
| BR-02 | task-hours ledger in 6.7 | manual |
| BR-03 | licence register | manual |
| BR-04 | submission field check | manual |
| BR-05 | SUB-FREEZE-01 | manual |
| BR-06 | reachability probe, SEC-SECRET-01 | manual/security |

---

### 6.2.9 Additional requirement families (added in revision 2, extended in revision 3)

These families resolve conflicts and close bypasses found in the first review. Each carries an
acceptance criterion and a planned test; none has been demonstrated. `[G#]`/`[L#]` refer to
the guarantees and limits of 6.6.3. Revision 3 adds `REV-07`–`REV-09`, `CRY-07`–`CRY-09`,
`RCP-08` and `MED-07`–`MED-09`, and grounds them in the two normative proposals of 6.6.9 and
6.6.10. Revision 5 adds `CRY-10`, the invariant `INV-26` and its test `IT-CRY-10`, the owner's
condition on `[P8]`.

#### Revocation semantics (`REV-*`) — resolves the `CORE-05` / `NFR-07` / `[L8]` conflict

Vocabulary used with its standard meaning: **verification** of a signature chain (does the
chain verify against the root) is distinct from **validation** of current status at time T
(is it still valid now); a **validity period** bounds the claim; **status purpose** names
what a status entry means. The standards' own position: `draft-ietf-oauth-status-list`
§5.1/§13.7 and W3C Bitstring Status List carry a publisher-declared `ttl`; SD-JWT VC leaves
status handling to verifier policy; UCAN is the only specification found that requires a
revocation store to be present. **No standard fixes a staleness limit and no standard
mandates fail-closed on an unreachable status source.** The max-staleness bound below is
therefore **our verifier policy profile, not a normative requirement**.

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| REV-01 | Signature-chain validity and current status at time T are two separate predicates with separate results | `[CONST §2.V]`; `draft-ietf-oauth-status-list`; W3C Bitstring Status List | A chain that verifies but whose status is revoked is refused; a chain with fresh status but an invalid signature is refused; the two reason codes are distinct | `UT-REV-01` |
| REV-02 | The revocation source is a **static revocation list published by the issuing origin** and fetched by the verifier (publication, authentication and update in 6.6.9); a list that cannot be parsed or resolved to an entry yields `deny` | `[D2]`; `[CONST §2.V]`; `REV-07` | List is fetched over HTTPS with CORS from the issuing origin; an unparsable list denies; an unknown authorization id denies | `IT-REV-05` (fetch), `UT-REV-04` (unparsable) |
| REV-03 | **Freshness** is the publisher-declared `ttl`/`exp` on the list. Our own verifier policy defines a max-staleness bound; a list without `ttl`/`exp`, or older than the bound, is stale. The bound is **our policy profile, not a normative requirement** | `draft-ietf-oauth-status-list` §5.1, §13.7; W3C Bitstring Status List `ttl` | A list inside the bound is accepted; a list past the bound or missing `ttl`/`exp` yields `deny`; the policy document records the bound and its non-normative status | `UT-REV-04`, `PT-REV-02` (example-based staleness table) |
| REV-04 | **Fail-closed on unknown state**: unreachable source, expired list, missing `ttl` → `deny`. The availability consequence (a dead static file denies everything) is an **accepted trade-off**, stated in the README next to the claim | `[CONST §2.V]` | Injected failure of each kind produces `deny`, never an implicit allow; the consequence is recorded in `[L15]` | `UT-REV-04` |
| REV-05 | Capability **expiry**: authorizations are short-lived; the clock-skew tolerance is stated in the policy (a declared number, e.g. ±120 s, our policy choice) and is applied consistently to `nbf`/`exp`/`ttl` | `[CONST §2.IV]`; `REV-03` | An expired authorization is refused; a boundary case inside the declared skew is accepted and one outside it is refused | `UT-REV-06` |
| REV-06 | **No promise of global, immediate revocation**: revocation is enforced by verifiers that consult the source; a disconnected verifier cannot learn of a revocation and is bounded by expiry. `[L8]` is rewritten to say exactly this | `[CONST §2.VIII]` | The README, the video and the plan state the bound; no text claims global revocation; a test asserts the offline verifier refuses after expiry | `IT-REV-03`, `SUB-LIMITS-01` (limits card review) |
| REV-07 | **Revocation list publication and authentication** (normative proposal, 6.6.9). Each issuing origin publishes its own list at a `.well-known` path on that origin (`/.well-known/agent-sovereignty-revocation.json`); a verifier consults the list of the issuer of the capability's **root key** only, never a third party's. The document is signed (Ed25519) by the same issuer key that roots the delegation chain, over the RFC 8785 JSON Canonicalization Scheme serialisation; the verifier pins the issuer public key, resolves it by `kid` for rotation, and verifies the signature. The document carries `issuer`, `kid`, `version`/`serial`, `issued_at`, `next_update`, `ttl` and `entries[]`; each entry identifies a revoked capability by the **hash of its random identifier** — never by anything derived from a subject, never by a low-entropy value (enumerable), and never by a protected field value. The issuer rewrites the static file; the verifier revalidates with a conditional request (`ETag` / `If-None-Match`), prioritises the document's own `ttl` over HTTP cache headers, and never treats the body of an error response as a list | `[CONST §2.V]`, `[CONST §2.VII]`; `REV-02`; `CRY-01`; 6.6.9 | A list verifies against the pinned issuer key over its canonical serialisation; a list signed by another key, or served from a third party's origin, is refused; an entry is a digest of a random capability identifier — an enumeration probe over a subject field or a postcode space recovers no entry; a `kid` rotation verifies under the overlapping pinned key; a revalidation with a matching `ETag` re-downloads nothing while a `ttl`-expired entry is refetched; a 404/500 body is never parsed as a list | `UT-REV-07`, `IT-REV-08`, `UT-RCP-05` |
| REV-08 | **Rollback and staleness rejection.** `version`/`serial` is monotonic and a list whose serial is older than the last seen is refused; a list past `ttl`/`next_update` by more than our declared maximum-staleness bound is refused; a list with no `ttl` is refused. Unreachable, signature-invalid, rolled-back, stale and `ttl`-less **all** deny (fail-closed), with the availability consequence already recorded as `[L15]`. The staleness bound is **our verifier policy profile, not a normative requirement**, and both fetchers — the browser-side verifier and the serverless MCP backend — apply it identically (the backend caches within `ttl` and re-validates the signature on every use) | `[CONST §2.V]`, `[CONST §2.VIII]`; `REV-03`, `REV-04`; 6.6.9 | Each of the five failure kinds yields `deny` with a distinct reason code, never an implicit allow; a replayed older list is refused even when its signature verifies; the policy document states the bound and its non-normative status; browser and backend produce the same decision for the same list and clock | `UT-REV-08`, `IT-REV-08`, `UT-REV-04` |
| REV-09 | **Write replay protection.** A **read** tolerates expiry-bounded replay; a **write** does not. A write executes only when (i) a reachable durable replay store records the capability's single-use nonce for the validity window, or (ii) the resource operation is **idempotent by construction** and keyed by the capability's unique identifier, so a replay is observably a no-op returning the original outcome rather than a second effect. If neither holds, or the store is unreachable or its state is lost, the write is **denied** (fail-closed); reads may proceed under expiry. The nonce is bound to the **request digest**, so a nonce cannot be replayed with different arguments. A stateless function cannot prevent replay inside the validity window without (i) or (ii), so the expiry window is the outer bound of the risk (`[L16]`). **Scope decision (6.7.2 S-k):** a durable replay store is a database and out of scope by `[CONST §1]`, so P0 implements (ii) only — one idempotent-by-construction write keyed by the capability identifier — and denies every write that is not idempotent by construction (`[L21]`) | `[CONST §2.V]`, `[CONST §1]`; `CRY-06`; `[L16]` | A replayed write inside the validity window has exactly one effect; the same nonce with a different request digest is refused; with no durable store and a non-idempotent operation the write is denied; an unreachable or empty store denies writes while reads still succeed under expiry | `UT-REV-09`, `IT-REV-09` |

#### Cryptographic trust and delegation (`CRY-*`)

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| CRY-01 | **Root of authority** is the issuing origin's key pair (Ed25519). The public key is published at a `.well-known` URL on the issuing origin and pinned by the verifier; a change of pinned key is refused until the person re-pins, and `kid`-based rotation with overlapping validity is the only accepted change (`CRY-09`). The same issuer key signs the revocation list (`REV-07`). The **trust-on-first-use limit** (`[L14]`) is stated next to the claim | `[CONST §2.VII]`, `[CONST §2.VIII]` | First fetch pins the key; a different key afterwards produces `deny` with a distinct reason code; a verifier that has never seen the origin records the first-use limit | `UT-CRY-01` |
| CRY-02 | The delegation token only **attenuates**: adding a restriction can never extend authority, and the authorizer supplies the ambient facts for audience, action and purpose rather than the token holder | `[CONST §2.IV]`; Biscuit attenuation rule; UCAN attenuation rule | Generated narrowings never widen the permitted set; a token whose ambient facts are supplied by the holder is refused | `PT-ATT-01…03`, `UT-CRY-02` |
| CRY-03 | **Chain validation** replays the token to the root key and verifies that every hop narrows; an attenuated chain verifies offline | `[CONST §2.IV]`, `[CONST §2.VII]` | A chain that verifies offline is accepted; a hop that widens is refused; re-ordering or dropping a hop breaks verification | `IT-CRY-03` |
| CRY-04 | **Binding**: every authorization is bound to the recipient origin, the action and the purpose | `[CONST §2.IV]`; prior art: SD-JWT `cnf`/`aud`+`nonce` as design reference only | A token issued for origin C and action `quote` is refused at origin B or for action `book` | `IT-CRY-04` |
| CRY-05 | Every authorization carries **expiry** (`exp`, optional `nbf`) and inherits the clock-skew tolerance of `REV-05` | `REV-05` | Expired or not-yet-valid tokens are refused; boundary cases follow the declared skew | `UT-CRY-05` |
| CRY-06 | **Replay protection**: a per-invocation nonce/`jti` **bound to the request digest**. For **reads**, the MCP verifier keeps a seen-nonce cache inside the validity window, and the plan states what a stateless serverless function can actually keep (module-scope memory, lost on cold start), so read replay protection there is best-effort and bounded by expiry (`[L16]`). **Writes do not tolerate that**: `REV-09` requires a reachable durable replay store or an operation idempotent by construction and denies the write otherwise | `[CONST §2.V]`, `[CONST §2.VIII]` | A replayed read nonce within the window is refused when the cache survives; a replayed write has exactly one effect or is denied; the limit is recorded and the test asserts the documented behaviour rather than a stronger claim | `IT-CRY-06`, `IT-REV-09` |
| CRY-07 | **Key generation and storage** (normative proposal, 6.6.10). Roles: the **publisher root key** (Ed25519) roots the delegation chain and signs the revocation list; each browser session holds an **ephemeral session key**. Generation in-browser via WebCrypto `generateKey` with `extractable: false`, so the private `CryptoKey` is never exportable to bytes; standard implementations only (`[CONST §2.VII]`), no in-house cryptography. Custody: the publisher root private key is generated offline and lives only in the serverless platform's secret store, injected as an environment binding at deploy time — it never enters the repository, a build artefact, a published manifest or a client bundle. **Shipping a private key in a public artefact is forbidden and is a reviewable violation.** Storage: the ephemeral session key is kept as a non-extractable `CryptoKey` in memory or in an IndexedDB structured clone — never in `localStorage` as bytes, never in a cookie, never in a URL | `[CONST §2.VII]`, `NFR-05`; `CRY-01`; 6.6.10 | `generateKey` yields a key whose `extractable` property is `false` and whose private half cannot be exported; a scan of repository, build output, published artifacts and client bundles finds no private key material; no key bytes appear in `localStorage`, in cookies or in any URL | `UT-CRY-07`, `SEC-SECRET-01` |
| CRY-08 | **Session-key binding and its limit** (6.6.10). Because there is no account system (declared out of scope, `[CONST §1]`), the backend issues a short-lived, narrowly scoped **session certificate** over a **single endpoint on the existing serverless MCP peer**, binding the session public key to the publisher root. **`[P8]` is approved conditional on `CRY-10`.** **Honest limit (`[L20]`):** this authenticates the key, not the person — there is no user authentication — so the certificate is scope-limited and short-lived and carries no authority beyond the declared origin and action; **and it confers no permission at all by itself (`CRY-10`, `INV-26`)** | `[CONST §1]`, `[CONST §2.VIII]`; 6.6.10; `[P8]` condition | The certificate verifies against the pinned root key and names the session public key, one origin, one action and a short expiry; a certificate presented for another origin or action is refused; a freshly certified session with no grant is denied on every protected operation (`IT-CRY-10`); the response schema and the README state that no person was authenticated | `IT-CRY-08`, `IT-CRY-10` |
| CRY-10 | **Obtaining a certificate confers no permission** — the owner's condition on `[P8]`, and invariant **`INV-26`**. The certificate authenticates a key and **nothing else**: it is not an authorization, not an attenuation and not a grant, and no code path reads a certificate as permission. Every protected operation still requires its own policy decision by `mediate()` and its own explicit grant; a session holding a certificate and no grant is denied on every one of them | `[P8]` condition; `[CONST §2.IV]`, `[CONST §2.V]`; `CRY-08`, `[L20]` | A freshly certified session that holds **no** grant is denied on **every** protected operation, exercised with an empty policy across all five decisions and against the MCP write; only an explicit grant admits an operation, never the certificate; no test path shows a certificate widening authority or substituting for a grant | `IT-CRY-10` |
| CRY-09 | **Rotation, loss and key revocation** (6.6.10): `kid`-based rotation with overlapping validity; loss of the ephemeral session key costs only that session; loss of the publisher root key invalidates every chain under it — the recovery step (generate a new root offline, redeploy it into the platform secret store, publish the new public key and re-issue) is recorded and it requires redeployment | `[CONST §2.VII]`, `[CONST §2.V]`; `CRY-01`; 6.6.10 | Two overlapping `kid`s verify during rotation; clearing the session key yields a new session with no privilege carried over; a retired root `kid` verifies nothing newly issued; the recovery step is written down and exercised once | `UT-CRY-09` |

#### Information flow through models (`LLM-*`) — closes the trivial bypass

The mechanism is **opaque references resolved at render time**. It has prior art and no
canonical name: the Dual LLM pattern's `$VAR1`; Prompt Flow Integrity's data IDs with a
trusted `Dec` at output; Fides' hidden variable names expanded "without any further LLM
queries"; CaMeL's interpreter rendering values instead of the planner. We adopt it: labelled
values never enter the model context, the model emits a reference token, and the runtime
substitutes the value after a policy check at the sink.

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| LLM-01 | **Labelled values never enter the model context.** The model sees an opaque reference token; the runtime substitutes the value after a policy check at the sink | `[CONST §2.III]`, `[CONST §2.VI]`; Dual LLM `$VAR1`; PFI data IDs + `Dec`; Fides hidden variables; CaMeL interpreter | Asking the model to repeat a labelled value yields only a reference token; the captured outgoing prompt contains no labelled literal | `ADV-LLM-01` |
| LLM-02 | **Vault isolation**: labelled values live in a runtime-side store; the model receives only references and their schemas | `[CONST §2.VI]`; PFI; Fides | The model context serialises to references plus schema names only; the vault is reachable from the render step, not from the model call | `UT-LLM-02` |
| LLM-03 | **Conservative label propagation**: model output text inherits the join of the context label; the runtime never treats model text as unlabelled. The invariant "no labelled literal in an outgoing prompt" is enforced at the `engine.top.llm` wrapper, with a redaction pass for any labelled literal that entered history from a tool result | `[CONST §2.IV]`, `[CONST §2.VI]`; CORE-02 | A prompt containing a labelled literal is refused or redacted before it leaves; model text derived from a labelled context is labelled at least as high | `ADV-LLM-03` |
| LLM-04 | **Context minimisation**: send predicates, booleans and ranges instead of values (Fides `output_type` lattice), per-call ephemeral context (PFI), a separated system prompt, and capped history | `[CONST §2.VI]`; Fides; PFI | The prompt for a policy-relevant field carries a predicate (e.g. `age >= 18: true`), not the value; history is capped; the system prompt is not concatenated with untrusted data | `UT-LLM-04` |
| LLM-05 | **The model provider is a recipient subject to the same disclosure policy**: a value in the prompt is disclosed to the provider. Local inference is architecturally verifiable; provider retention terms are contractual only. The provider is a declared recipient and trust boundary in the threat model (6.6.1) | `[CONST §2.VIII]` | The threat model lists the provider as a recipient; a captured prompt for a refused field contains no value; the contractual-only nature of retention is stated in the README | `SEC-LLM-05` |
| LLM-06 | **Realistic guarantee scope**: we claim explicit secrecy for confidentiality and non-interference for integrity at **declared sinks** only. We do **not** claim implicit-flow freedom (order, timing, whether a tool ran), control-flow integrity (our plan is the model's own tool-call sequence — Fides' dynamic planner, not CaMeL's compiled plan), or that a receipt proves nothing left through free text. Residual attacks named: inference from predicates and field names, covert signalling by placeholder choice, history accumulation, template framing at the render sink | `[CONST §2.VIII]` | The declared guarantee `[G9]` is scoped to declared sinks; `[L7]` and `[L13]` carry the exclusions; a test asserts the receipt text does not claim implicit-flow freedom | `SEC-LLM-06` |

#### Receipts and leakage through observability (`RCP-*`)

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| RCP-01 | `mediate()` is **synchronous and deterministic** and returns the decision. Receipt generation and signing are **asynchronous and never block or alter** the decision. Enforcement never depends on signing success: a signing failure leaves the decision enforced and the audit record marked unsigned with a reason | `[CONST §2.III]`, `[CONST §2.V]` | An injected slow signer does not change turn timing enough to matter and never changes the decision; an injected signer failure yields the same enforced decision plus an unsigned record with a reason | `UT-RCP-06` |
| RCP-02 | An authorization that must be **verifiable by a peer** (the MCP validator's input) is a different case: it fails closed if the token cannot be produced or verified | `[CONST §2.V]`, `[CONST §2.VII]` | A peer-verifiable authorization that cannot be produced or verified produces `deny`, not an unsigned advisory | `IT-RCP-07` |
| RCP-03 | **Never commit to a low-entropy value.** A postcode, a date of birth or an ID number are recoverable by enumeration even with a salt (the unsalted/low-entropy digest enumeration issue). Commit to a **random per-request nonce** instead | `[CONST §2.VI]`, `[CONST §2.VII]` | No receipt, log or trace field is a digest of a low-entropy value; an enumeration attack over a postcode space recovers nothing from a receipt | `UT-RCP-05` |
| RCP-04 | Where a salted disclosure is genuinely needed, use a **128-bit independent salt** (RFC 9901 §4.2.1/§9.3) | RFC 9901 §4.2.1, §9.3; `[CONST §2.VII]` | Salt is 128 bits, independent per use, never reused across fields | `UT-RCP-05` |
| RCP-05 | A receipt records label **names** and never label values, never copies free text, and never claims the decision was *correct* — only who recorded what | `[CONST §2.VI]`, `[CONST §2.VII]`; `[L10]` | `SEC-OBS-01…03` scan finds no value and no free text; the receipt format documents the authenticity/correctness separation | `UT-RCP-01…03`, `SEC-OBS-01` |
| RCP-08 | **A receipt must not be able to serve as a replay instrument.** A receipt documents a decision; it must not be usable as an authorization, as a capability, or as a one-time nonce. Its nonce commitment stays a commitment: the verifier refuses a receipt presented as an authorization, as a capability, or as the nonce of a write, and no receipt field may equal a replayable capability nonce. Accepting a receipt as an instrument would let any observer of an audit trail re-execute a write | `[CONST §2.V]`, `[CONST §2.VII]`; `CORE-08`; `REV-09`; `[L10]` | A receipt presented as an authorization, a capability or a write nonce is refused with a distinct reason code; no receipt field can be substituted for a capability nonce; a replayed receipt used as an instrument produces no effect | `UT-RCP-08` |

#### Mediation and interception (`MED-*`) — the feasibility contract

| ID | Requirement | Source | Acceptance criterion | Planned test |
| --- | --- | --- | --- | --- |
| MED-01 | Mediation is established through reachable, non-invasive surfaces: the writable **instance surface** plus a `window.fetch` catch-all. No runtime module byte is edited on the default path (`[D3]` is **conditional** on the Phase 0 proof of concept) | `[O1]`, `[O2]`, `[O4]`, `[O5]`; `[D3]` | The proof of concept mediates requests, responses, actions and consent with a byte-identical runtime module tree (checksum diff empty) | `IT-MED-01…05`, `IT-CHOKE-01` |
| MED-02 | **No outbound request leaves the origin unless it passed the policy point**: pre-deny at `engine.resolveRemote`/`engine.resolveMcp` before any fetch, and the fetch catch-all refuses any request the policy point did not authorise | `[CONST §2.V]`; `[O4]`, `[O5]` | A refused destination produces zero fetches in the network log; an unauthorised direct fetch from any module is refused | `IT-MED-01` |
| MED-03 | **Returned data is re-filtered on re-entry**: interception at `engine.registry` (`.set`/`.get`, the `.cache` map `origin::name -> Session`) or at `Session.invoke` observes and filters a peer's returned `sly_data` before it reaches the agent context | `[CONST §2.V]`; `[O4]` | A labelled field returned by a peer is filtered before it appears in agent context, DOM, storage or trace | `IT-MED-02`, `IT-CHOKE-02` |
| MED-04 | **A declining hook must not leak budget, and a missing hook must never mean allow.** After `onConsent` returns `"decline"` the remote budget is released (the ordering that PR #154 made load-bearing); a missing or throwing hook refuses | `[O3]`, `[O9]`; `[CONST §2.V]` | The probe shows the budget released after `"decline"`; an unset `onConsent` refuses rather than allowing, overriding the runtime default | `IT-MED-04`, `UT-FC-01` |
| MED-05 | The fetch catch-all **preserves response semantics** for the runtime's SSE reader (a readable `Response` body, because `llm.js` `_readSse` consumes `resp.body.getReader()`) and does not alter the observable behaviour of a turn | `[O5]`; `[CONST §2.I]` | A streamed chat-completion response wrapped by the catch-all parses identically to the unwrapped one; `E2E-SCN-01` observable behaviour unchanged | `IT-MED-05` |
| MED-06 | A request the layer **cannot attribute to a mediated decision** (unknown intent) is refused rather than allowed | `[CONST §2.V]`; `[O6]` | A fetch issued outside any mediated intent produces `deny` with a reason code and a receipt | `IT-MED-06` |
| MED-07 | **Concurrency.** Inside the runtime's `maxConcurrency: 4` and the 90 s composition deadline, mediation stays correct: parallel mediations of the same capability, a revocation arriving while a mediated operation is in flight, and two concurrent turns competing for the remote budget all fail closed on stale state. The remote budget is never double-spent, and there is **no check-then-use window**: the decision and the effect act on the same state snapshot, re-evaluated immediately before the effect. **S-v:** the executed cases of `IT-MED-07` in P0 are the first two and the check-then-use assertion; the two-turns budget case is deferred because the budget counter is the runtime's own and the layer adds no remote call (`NFR-09`) | `[CONST §2.V]`; `[RT engine.js]` budgets (`maxConcurrency: 4`, `deadline: 90_000`); `MED-02`; `REV-09` | Parallel mediations of one capability each receive a decision over the same policy snapshot and yield at most one effect; a revocation landing in flight denies the next effect; a state change injected between decision and effect denies rather than proceeds | `IT-MED-07` |
| MED-08 | **A redirect to a different origin is a new destination.** The specification requires it, and a 302/307 from a peer or from the MCP endpoint to another origin must be re-evaluated by the mediator and **denied when the new origin is not permitted**; a redirect chain crossing origins is evaluated hop by hop. The known upstream gap — MCP redirects are followed without review (`[O10]`) — cannot be patched in the runtime module (`[D3]`), so it is defended at our fetch wrapper: `redirect: "manual"`, re-evaluate, deny | `[SPEC]` redirect clause (section not read; 6.2.7); `[O10]`; `[CONST §2.V]`, `[CONST §2.IV]` | A 302/307 to an unpermitted origin produces `deny`, its body is never parsed and no labelled field leaves; a permitted redirect is receipted as a new destination; a two-hop cross-origin chain is evaluated per hop; the test fails if any redirect is followed without a decision | `IT-MED-08` |
| MED-09 | **Alternate channels inside the controlled perimeter are enumerated and each carries a declared disposition**: mediated, refused, or declared unmediated with a limit. The channels are site actions and the action bridge (`postMessage`, `MessagePort`), the coded-tool sandbox worker, a same-origin MCP call (which the runtime does not send to third-party approval), `window.fetch`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, form submission, `localStorage`/`sessionStorage`/cookies, the LLM router request and the observability artefacts of `[CONST §2.VI]`. The disposition table is in 6.8.2; no channel inside the perimeter is left undeclared. **S-o:** the channels the runtime does not open (`WebSocket`, `EventSource`, `navigator.sendBeacon`, a form target) are carried as **static disposition rows with a declared limit**, not as executed tests; the executed enumeration covers only the channels the runtime actually uses (site actions and the action bridge, the coded-tool sandbox, same-origin MCP, `window.fetch`, `localStorage`/`sessionStorage`/cookies, the LLM router request, the observability artefacts) | `[CONST §2.V]`, `[CONST §2.VI]`; `SEC-06`; `[O6]`, `[O7]` | The enumeration test asserts one executed disposition for every channel the runtime uses; a labelled value on a mediated channel is filtered before it leaves; a refused channel produces no egress and a reason code; every channel that is not executed carries a static row, a `[L#]` entry and appears in the README limits | `IT-MED-09` |

---

## 6.3 Data & Resource Analysis

### 6.3.1 Inventory and schemas

| Artifact | Format | Key structure (verified) | Owner |
| --- | --- | --- | --- |
| `agent-manifest.json` | JSON, at site base, CORS | tolerant parse, unknown keys kept and ignored (`[RT remote.js]` `fetchManifest`); carries `llm_config`, network identity, peer allow-list (`allowed_peers`, `peer_policy.mode`, `peer_policy.deny_origins`, `web_policy.*`), optional `actions` block, optional curated metadata | each origin |
| `<network>.network.json` | JSON (HOCON-tolerant parser `[RT hocon.js]`) | agents (each with `name`, instructions, tools, invocation schema), `tools` (non-empty), front man, `max_steps`, `llm_config`, `allow.to_downstream.sly_data` / `allow.from_downstream.sly_data` / `allow.to_upstream.sly_data` with fallback `allow.sly_data` (no wildcard: `"*"` is a literal field name), `slyData: {reads, writes}` per action | each origin |
| `links.json` | JSON | `version: 1`; `networks[<network name>][<symbolic ref>] -> peer URL` | origin A (and each publishing peer) |
| Optional `agent-mcp.json`, `.well-known/<protocol>.json`, `bridge/action-bridge.html`, `/.well-known/agent-card.json` | JSON/HTML | as specified by the profile; only if used | as applicable |
| Revocation list (ours, 6.6.9) | `/.well-known/agent-sovereignty-revocation.json`, JSON, signed, static, CORS | Ed25519 signature over the RFC 8785 canonical serialisation; `issuer`, `kid`, `version`/`serial`, `issued_at`, `next_update`, `ttl`, `entries[]` keyed by the hash of a random capability identifier | the issuing origin (A) |
| Session certificate (ours, 6.6.10) | short-lived signed statement (same format as the delegation token, S-m) | `kid`, session public key, issuer, origin, action, `exp` — signed by the publisher root key; **authenticates a key and confers no permission (`CRY-10`, `INV-26`)** | a Cloudflare Pages Function on the existing serverless MCP peer (`[P8]`, approved conditional on `CRY-10`) |
| Abuse counters (ours, `[P2]`/`[P9]`/`[D7]`) | D1 table inside the Pages Function, the **only** storage binding of the single backend (`[D7]`); KV rejected for this (`[O12]`: eventual consistency up to 60 s or more, one write per second per key, so it cannot hold an atomic counter either) | a per-IP counter keyed by a hash of the client address, a single global daily counter, and the inference proxy's budget reservation/reconciliation ledger — **consumption, budget and abuse-control state only**: no personal data, no authorization, no credential, no conversation, no labelled value | the single serverless backend (`[P2]`), under `[D7]` |
| Policy declaration (ours) | additive keys in the manifest/network artifact (unknown-key tolerant) + a JSON policy document | labels, allow rules, attenuation caveats, revocation references, receipt issuer key | our layer |
| Decision receipt (ours) | canonical JSON + Ed25519 signature | decision, request digest, policy identity/version, label **names**, attenuation chain, issuer, timestamp | our layer |
| Scenario dataset (`[P5]` relocation, approved) | static JSON/JSON in-repo fixtures | personal-data wallet fields with labels; relocation requirements; transport quotes — **synthetic only** | our scenario |
| Published site bundle | static HTML/JS/CSS + `<site>/runtime/` (copied reference runtime, Apache-2.0) | ESM | each origin |

### 6.3.2 Entities and relations

- **Principal (the person)** owns the wallet at origin A and the policy; the only party able
  to grant, narrow or revoke authority.
- **Origin** is the trust boundary. Three origins are distinct hosts; GitHub Pages gives one
  origin per account, which is why `[P1]` was raised. `[P1]` is **approved**: three Cloudflare
  Pages projects, each served at `<project>.pages.dev`, give three distinct origins and require
  no custom domain (`[O11]`).
- **Data is synthetic everywhere** (`[P5]`, approved): **no real personal data may enter the
  fixtures, the demo or the repository**. A fixture that resembles a real person is a defect
  to be replaced, not a convenience.
- **Agent** belongs to an origin and has declared tools and instructions.
- **Label** tags a data value; labels form the lattice of CORE-02; relations: join on
  derivation, subset comparison on disclosure, caveat on delegation.
- **Authorization** is issued by the principal, may be attenuated, and is verified offline.
- **Delegation** links grantor → recipient with a strictly narrower authorization.
- **Action** has `effect` ∈ {`read`, `write`, `irreversible`}; default `write`
  (`[RT actions.js]`); `execute(plan, confirm, id)` always calls `confirm`.
- **Receipt** documents one decision and links to the prior receipt it continues
  (provenance chain).
- **Peer** is an origin with a network; peers are referenced symbolically and resolved via
  `links.json`.

### 6.3.3 Data flow

1. The person states a task on origin A; origin A's agent plans.
2. A tool/agent step that crosses to origin B or C is intercepted at the policy point through
the reachable instance surface: `engine.resolveRemote` / `engine.resolveMcp` are wrapped to
pre-deny before any fetch, and a `window.fetch` catch-all mediates every request and response
(`[O4]`, `[O5]`; hypothesis `[H1]`, to be settled by T-004). **Module-level monkey-patching
of `filterSlyData()` or `dispatchToolCall()` is impossible** (`[O1]`): they are module-level
functions reached through ESM named import bindings and called as bare identifiers.
3. Labels on the payload determine the decision set: `allow` / `deny` / `redact` /
`require_consent` / `require_proof`.
4. On `require_consent` the site's own `engine.onConsent` / `engine.onLinkRequired` hook
(plain writable instance properties assigned in the `Engine` constructor and written once by
`[RT ui.js]` `mountApp`, so the site replaces them after mounting — `[O2]`) surfaces
destination and fields to the person.
5. On `allow`/`redact` the payload is built and sent; the decision record is produced
synchronously by `mediate()` and the receipt is signed asynchronously (`RCP-01`).
6. Return data re-enters through `filterSlyData()` and is re-filtered at the registry or
session boundary (`[O4]`); a remote tool call at origin B reaches the MCP backend, which
re-validates the attenuated authorization independently.
7. An action with `effect` `write` or `irreversible` passes through `onActionConfirm`.

Critical observations driving the design: the single filtering choke point for
private-context field rules is `filterSlyData()` in `[RT kernel.js]`, and `validateNetwork()`
does **not** check JSON Schema validity, `allow` rules, cycles or model names — but that
choke point is **not writable from outside** (`[O1]`). What is writable is the engine
instance surface (`[O4]`) and the global `fetch` (`[O5]`). The plan therefore treats
`[D3]` (wrap, do not fork) as **conditional on the Phase 0 proof of concept (T-004)**, not
proven, and records the fallback ladder in 6.4.12.

### 6.3.4 Quality issues and limitations observed

- The `allow.*.sly_data` rules are field-name allow-lists with no wildcard and no flow model:
  they cannot express propagation, attenuation or revocation. That is the gap we fill.
- `peer_policy.*` is origin-granular: no per-network identity, no flow model.
- Per-turn budgets are hardcoded, so the scenario must be small by construction.
- `coded_tools` runs in an isolated Web Worker (no network, no DOM, no imports, 15 s, one
  bundle per manifest) and cannot host a policy engine that intercepts flows.
- Per-action `slyData: {reads, writes}` allow-lists and `mergeToolSlyData()` already exist in
  the actions contract and the runner — reusable, not to be re-invented.
- `actions` transport uses `postMessage`, protocol `nsdeploy-actions-v1`, transferring a
  `MessagePort`.
- Open upstream issues: #32 "Request: official hooks for safety checks on partner networks
  and actions" and #63 "Browser runtime does not consistently enforce peer policy or report
  failed turns" — both corroborate the need for our layer and the risk of relying on runtime
  behaviour we do not control.
- The spec allows alternative implementations (`[SPEC §1]`: "An implementation MAY use
  different internal libraries or agent frameworks and it conforms when it produces and
  consumes the same public artifacts and observable behaviors"), and `[RT README]` states the
  runtime is an example that becomes the site owner's to change after copying. We nevertheless
  intend to keep the runtime modules byte-unchanged (`[D3]`), so a future official validator
  sees an additive difference — but see the next three bullets, which qualify that intent.
- **Runtime-to-runtime edges are ESM named import bindings** (`[O1]`): no `import * as`, no
  import map, and `filterSlyData` / `dispatchToolCall` are called as bare identifiers
  (`filterSlyData(ctx.slyData, allowedDownstreamSly(...))`,
  `await dispatchToolCall(callCtx, call.entry, ...)`). Assigning
  `kernel.filterSlyData = …` throws `TypeError`, and would be ineffective anyway because call
  sites are bound at instantiation. **Module-level monkey-patching is impossible.**
- **Declarative-only control is partial** (`[O6]`): `manifestAllowsPeer` + `_assertAllowedPeer`
  on every `resolveRemote`/`resolveMcp`; `filterSlyData` driven by `allowedDownstreamSly` /
  `allowedFromDownstreamSly` / `allowedUpstreamSly`; `websiteToolRefusal` checking
  `manifest.actions.agentTools`; `ActionRegistry.register` validating
  `effect`/`availability`/`callerOrigins`. It cannot inspect request or response content,
cannot see LLM router calls, and does not stop a same-origin MCP call.
- **The browser page loads its modules directly** (`[O8]`):
  `<script type="module" src="site.js">` then `await import("./runtime/index.js")`, all
  internal specifiers relative — so a wrapper module at the same path *would* be honoured, at
  the cost of changing the shipped file set (renaming `kernel.js` to `kernel.orig.js` and
  adding a shim). That is recorded as fallback (b) in 6.4.12, not as the default.
- `actions.module` + `registerActions(actions)` receives every website action execution and
  can inspect or mutate args, or throw to refuse (`[O7]`) — but a refusal surfaces as a
  receipt with `status:"unknown"`, not a clean skip.
- Open upstream issues: #32 "Request: official hooks for safety checks on partner networks
  and actions" (open, asks for exactly the hooks we want), #63 "Browser runtime does not
  consistently enforce peer policy or report failed turns" (open, lists four conformance
  gaps), PR #175 (open) fixes one of them, and PR #154 (merged) made consent-card ordering
  load-bearing (`[O9]`): `dispatchToolCall` consumes the remote budget **before** the card and
  calls `releaseRemoteBudget` on decline. A hook that returns `"decline"` must be aware of
  that ordering (`MED-04`, `IT-MED-04`).

### 6.3.5 Edge cases to handle

Empty policy (deny all); unknown label (deny); label name that looks like a wildcard `"*"`
(literal field name, not a wildcard); a field renamed between hops (still labelled by value
channel); a labelled value embedded in free text (carries no label — a stated limit, see
6.6.3); replayed receipt; replayed invocation nonce (`CRY-06`); expired or revoked
authorization; **a revocation list that is unreachable, stale, or has no `ttl`/`exp`
(`REV-03`, `REV-04`)**; **an `onConsent` hook that is unset or throws — the runtime default is
*allow*, so the layer must refuse (`[O3]`, `MED-04`)**; **a request not attributable to any
mediated intent (`MED-06`)**; **a streamed LLM response whose readable body the catch-all must
reproduce (`[O5]`, `MED-05`)**; **a labelled literal that arrived in history from a tool
result (`LLM-03`)**; peer origin down during judging; manifest with an unknown key; network
with an unreachable peer URL; a write action returned by a remote agent; budget exhaustion
mid-turn (4th remote call reached); `depth` 5 reached; model refusing to emit a tool call;
duplicate receipt identifiers; clock skew between origins; **a 302/307 redirect to a different
origin (`MED-08`, `[O10]`)**; **two concurrent turns, or parallel mediations of the same
capability, inside `maxConcurrency: 4` (`MED-07`)**; **a revocation arriving while a mediated
operation is in flight (`MED-07`)**; **a revocation list whose signature fails, whose `serial`
is older than the last seen, or whose body is an error page (`REV-07`, `REV-08`)**; **a write
replayed inside the validity window (`REV-09`)**; **a receipt presented as an authorization,
a capability or a nonce (`RCP-08`)**; **an alternate channel listed in `MED-09`**; **loss of
the ephemeral session key or of the publisher root key (`CRY-09`)**; **a session that holds a
valid certificate and no grant — denied on every protected operation (`CRY-10`, `INV-26`)**;
**an inference request over a hard cap, over the daily counter or with the kill switch on —
refused before any provider call (`NFR-11`)**; **a provider key missing or rotated in the
Function's secret binding (`[P2]`)**.

### 6.3.6 Processing strategy

Static artifacts only — no database of authorization or personal data, and no server state
beyond the single serverless backend (`[CONST §1]`, `[P1]`: Cloudflare Pages Functions). The
**only** storage attached to that backend is its D1 binding, and `[D7]` fixes what it may
hold: **consumption control, budget enforcement and abuse prevention only** — the global daily
counter, the per-IP counter (a hash of the client address) and the inference proxy's budget
reservation/reconciliation ledger of `NFR-13`/`INV-27`. **D1 must never hold personal data,
authorizations, credentials or conversations**, and it must not be extended to any other
functionality without the owner's explicit approval (`[D7]`); the durable write-nonce replay
store of `REV-09` arm (i) is a different use, is **not** authorized by `[D7]` and remains out
of P0 (S-k, `[L21]`). All scenario data is
synthetic and committed (`[P5]`: no real personal data); all decisions are computed in the
browser; receipts are canonicalised before signing; label names (never values) are what
appears in observability. Observability artifacts are filtered by the same policy before
emission (SEC-09).

---

## 6.4 Architecture & Solution Strategy

### 6.4.1 Architectural shape

Four layers with a strict one-way dependency rule: `core/` (pure security library) ←
`adapters/` (OWA integration) ← `scenario/` (three origins, UI, MCP backend). `core/` imports
no adapter, no scenario, no DOM and no runtime module (`[CONST §2.II]`, CORE-10).

Within `core/`, evaluation and receipt signing are two steps, not one: a **synchronous,
deterministic `mediate()`** returns the decision, and an **asynchronous** receipt step signs
the resulting decision record without ever blocking or altering the decision (`RCP-01`).
Labelled values are held in a **vault** inside `core/` so that only opaque references, never
values, can reach a model context (`LLM-01`, `LLM-02`).

**One backend, one storage binding (`[D7]`).** The single serverless backend is a Cloudflare
Pages Function (`[P1]`) and the only storage attached to it is a **Cloudflare D1 binding
inside that same Function** — a storage binding **of the existing backend, not a second
backend** — scoped **exclusively** to consumption control, budget enforcement and abuse
prevention (`NFR-11`, `NFR-13`, `INV-27`). It holds the inference proxy's counters and its
budget reservation/reconciliation ledger and **must never hold personal data,
authorizations, credentials or conversations**, and it must not be extended to any other
functionality without the owner's explicit approval. The durable write-nonce replay store of
`REV-09` arm (i) is a different use and stays out of P0 (S-k); `[D7]` does not authorize it.
`constitution.md` v1.1 records the same boundary.

### 6.4.2 Component and data-flow diagram

```mermaid
flowchart TB
  subgraph CORE["core/ - pure JS security library, no OAW, no DOM, no scenario"]
    LBL["Label algebra: join, meet, label propagation"]
    POL["Deterministic synchronous mediate() evaluator"]
    ATT["Attenuation operator: narrow only"]
    REV["Revocation: chain validity and status at T, fail-closed"]
    RCP["Decision record + async Ed25519 receipt"]
    OBS["Redaction-safe observability model"]
    VAULT["Opaque-reference vault: labelled values never reach a model"]
    DEC{"Decision"}
    LBL --> POL
    POL --> DEC
    DEC -->|allow| RCP
    DEC -->|deny| RCP
    DEC -->|redact| RCP
    DEC -->|require_consent| RCP
    DEC -->|require_proof| RCP
    ATT --> POL
    REV --> POL
    OBS --> RCP
    VAULT --> POL
  end

  subgraph ADAPT["adapters/ - OAW integration, instance surface only, no runtime module edited"]
    APOL["Policy loader from additive manifest/network keys"]
    ACHOKE["Mediation adapter: resolveRemote/resolveMcp pre-deny, registry/session re-entry, window.fetch catch-all"]
    ACONS["Consent hooks: onConsent, onActionConfirm, onLinkRequired (replaced after mountApp)"]
    ADELEG["Delegation adapter: issue and attenuate across links.json refs"]
    AERR["Fail-closed error adapter"]
    ALLM["LLM guard: no labelled literal in an outgoing prompt, render-time substitution"]
  end

  subgraph RUNTIME["<site>/runtime/ - official reference runtime, unmodified modules"]
    MAN["remote.js fetchManifest - tolerant parse"]
    KERN["kernel.js validateNetwork, filterSlyData choke point"]
    RUNN["runner.js dispatchToolCall, mergeToolSlyData"]
    ENG["engine.js runTurn - hardcoded budgets"]
    UI["ui.js mountApp - assigns consent hooks"]
  end

  subgraph A["Origin A - sovereign personal-data wallet"]
    AUI["Wallet UI + flow and decision inspector"]
    AAG["Wallet agent network"]
  end
  subgraph B["Origin B - relocation service + Cloudflare Pages Functions (P1)"]
    BAG["Relocation agent network"]
    MCP["Pages Function: MCP tool, independent authorization validation"]
    PROXY["Pages Function: publisher-funded inference proxy (P2), provider key only on context.env, abuse caps, atomic budget ledger on the single D1 storage binding (D7)"]
  end
  subgraph C["Origin C - transport company"]
    CAG["Transport agent network"]
  end

  AUI --> ENG --> RUNN --> KERN
  KERN --> ACHOKE --> POL
  ACHOKE --> LBL
  ACHOKE --> VAULT
  MAN --> KERN
  UI --> ACONS --> DEC
  ADELEG --> ATT
  ADELEG --> RCP
  AERR --> DEC
  APOL --> POL
  ALLM --> VAULT
  ALLM --> POL
  RUNN -->|fetch, mediated by the catch-all| BAG
  RUNN -->|fetch, mediated by the catch-all| CAG
  RUNN -->|"kind: agent"| AAG
  BAG --> MCP
  MCP -->|"verifies attenuated authorization independently"| REV
  RUNN -->|"inference request, mediated by the catch-all, no key in the client"| PROXY
  PROXY -->|"provider call, provider key read from context.env (P2)"| PROV["Model provider - declared recipient (LLM-05)"]
  RCP -.->|"signed receipt, verified in browser"| AUI
```

### 6.4.3 Data flow of one mediated turn

```mermaid
sequenceDiagram
  autonumber
  actor P as Person
  participant A as Origin A (wallet + inspector)
  participant R as Reference runtime (wrapped)
  participant ACH as Adapter at choke point
  participant CORE as Security core
  participant B as Origin B (relocation + MCP)
  P->>A: state the task
  A->>R: start turn (engine.runTurn, hardcoded budgets)
  R->>R: plan and dispatch tool call
  R->>ACH: outbound request reaches resolveRemote/resolveMcp, then the fetch catch-all
  ACH->>CORE: MediationRequest (policy + observed labels + destination + context)
  CORE-->>ACH: MediationResult, synchronous and deterministic: decision + reason code
  ACH--)CORE: asynchronous: audit record + Ed25519 signature (never blocks the decision)
  alt require_consent
    ACH->>P: onConsent / onLinkRequired: destination and fields
    P-->>ACH: consent or refusal; budget released on decline (PR #154 ordering)
  else require_proof
    ACH->>ACH: verify chain offline, then status fail-closed
  end
  ACH->>R: permitted payload (possibly redacted) or refusal
  R->>R: prompt carries opaque references only, never a labelled literal
  R->>B: cross-origin request, within 4 remote calls / 1 per peer / 90 s
  B->>B: MCP tool validates attenuated authorization independently
  B-->>R: data re-enters through filterSlyData
  R->>ACH: re-entry filter at the registry / session boundary
  ACH->>CORE: labels on returned data
  CORE-->>ACH: decision + reason code; receipt signed asynchronously
  ACH->>P: inspector shows flow, decision, provenance, receipt (no protected value)
```

### 6.4.4 Module responsibilities

| Module | Responsibility | Must not do |
| --- | --- | --- |
| `core/labels` | Label lattice, join/meet, propagation rules, label comparison | Know about HTTP, DOM, peers or scenario vocabulary |
| `core/policy` | Synchronous deterministic `mediate()` over a `MediationRequest`, returning a `MediationResult` with one of five decisions and a reason code; deny by default | Call a model; perform I/O; depend on wall-clock time; await anything |
| `core/crypto` | Root of authority, key pinning at `.well-known`, chain validation, binding to origin/action/purpose, expiry, nonce and request-digest binding (`CRY-01`…`CRY-06`, `CRY-07`…`CRY-09`, `REV-09`) | Invent a primitive; hide the trust-on-first-use limit; export a private key; hold a private key of the browser's session |
| `core/attenuation` | Issue and narrow authorizations, monotonicity, offline chain verification | Widen authority or accept a widening |
| `core/revocation` | Separate chain validity from status at time T; consult the issuer's signed static list; verify the list signature over its canonical form, reject rollback and staleness, apply the declared freshness policy; refuse when status cannot be established (`REV-01`…`REV-08`) | Treat unknown, stale, rolled-back, badly signed or `ttl`-less status as valid; promise global revocation; treat an error body as a list |
| `core/receipts` | Canonical serialisation, **asynchronous** Ed25519 sign and verify, provenance chain, nonce commitments, decision/authenticity separation | Block or alter a decision; imply a valid signature means a correct decision; commit to a low-entropy value |
| `core/observability` | Build trace/log/error records that never carry a protected value | Emit a value that the policy refused to disclose |
| `core/vault` | Hold labelled values runtime-side as opaque references; render-time substitution after a policy check at the sink; redaction of labelled literals found in history | Hand a value to a model call; treat model text as unlabelled |
| `adapters/policy-source` | Load our declarative policy from additive manifest/network keys; tolerate unknown keys | Mutate or fork runtime modules |
| `adapters/enforcement` | Mediate at the reachable instance surface (`resolveRemote`, `resolveMcp`, `registry`, `sandbox`, `actions`) plus a `window.fetch` catch-all; re-filter returned data; treat a cross-origin redirect as a new destination; keep the channel enumeration of `MED-09` honest | Patch a runtime module binding; introduce a second, bypassable path; break the SSE reader; follow a redirect without a decision |
| `adapters/consent` | Replace `engine.onConsent`, `engine.onActionConfirm`, `engine.onLinkRequired` after `mountApp`; confirm `write` and `irreversible` with destination + arguments; refuse when a hook is unset; handle the PR #154 budget ordering on decline | Rely on the runtime's `effect === "irreversible" && ctx.isTop` branch alone; rely on the runtime's falsy-return-allows default |
| `adapters/delegation` | Turn `links.json` peer refs into identities; issue and attenuate one authorization across the fixed A→B→C path | Assume the peer honours anything |
| `adapters/llm-guard` | Enforce "no labelled literal in an outgoing prompt" at the `engine.top.llm` wrapper; substitute references at the render sink; cap and minimise context | Send a value to the provider; trust provider retention |
| `adapters/fail-closed` | Convert parse/network/adapter errors into refusals with a reason code | Leak sensitive detail in the error |
| `scenario/origin-a` | Wallet UI, single-flow inspector plus decision list, consent prompts, receipt display | Contain policy logic |
| `scenario/origin-b` | Relocation network + one serverless MCP tool with independent validation (S-p: one tool only) | Trust a client-side "allowed" flag |
| `scenario/origin-c` | Transport network + cross-origin consent participant | Contain policy logic |
| `scenario/shared-fixtures` | Synthetic data and declarations | Hold real personal data |

### 6.4.5 Internal contracts

| Contract | Signature (names, not committed code) | Invariants |
| --- | --- | --- |
| `Label` | `join(a, b)`, `meet(a, b)`, `labelOf(value, fieldName)` | `INV-1` associative, commutative, idempotent; `INV-2` a derived label is ≥ the join of its contributors |
| `PolicyDecision` | `allow \| deny \| redact \| require_consent \| require_proof` + a reason code + labels involved (names) | `INV-3` exactly one of the five, never `undefined`; `INV-4` deny by default |
| `MediationRequest` | `{operation, destinationOrigin, labels, action, purpose, intentId, payloadRef}` | `INV-5` every request is attributable to an intent (`MED-06`); no label value is carried in the request record |
| `MediationResult` | `mediate(policy, request, context) -> {decision, reasonCode, labelsInvolved, intentId}` | `INV-6` pure, total, synchronous, deterministic; unparsable input → `deny`; `INV-7` the result is independent of whether a receipt can be signed (`RCP-01`) |
| `Capability` | `attenuate(authorization, narrowing) -> authorization \| refusal`, `verifyChain(authorization, rootKey) -> ok \| refusal`, `status(authorization, list, now) -> active \| revoked \| unknown` | `INV-8` the result permits ⊆ input permits; widening is impossible, not merely refused politely; `INV-9` chain validity and status are separate results (`REV-01`); `INV-10` `unknown` or stale status evaluates as refusal |
| `Receipt` | `record(result) -> auditRecord` (synchronous); `sign(record, key) -> Promise<signedReceipt>`; `verify(signedReceipt, publicKey) -> boolean` | `INV-11` canonical bytes; independent of the evaluator; never contains a protected value, free text or a low-entropy digest; `INV-12` a failed signature marks the record unsigned and leaves the decision enforced |
| Observability | `record(event, labels) -> sanitisedRecord` | `INV-13` output contains label names only |
| Adapter hook | `install(runtimeEngine, policySource, core)` | `INV-14` idempotent; leaves runtime module bytes unchanged on the default path (`[D3]`, conditional on T-004); attaches only to the reachable instance surface and `window.fetch` |
| Consent hook | `engine.onConsent(req) -> Promise<boolean>`, `engine.onActionConfirm(req) -> Promise<boolean>`, `engine.onLinkRequired(req) -> Promise<boolean>` | `INV-15` set after `mountApp`; every `write` and `irreversible` action confirmed; `INV-16` an unset or throwing hook refuses, overriding the runtime's falsy-return-allows default (`[O3]`); `INV-17` a decline releases the remote budget (`[O9]`) |
| MCP validator | `validateAuthorization(authorization, requestDigest, publicKey, now, list, seenNonces) -> ok \| refusal`, plus `admitWrite(capability, requestDigest, store, operation)` | `INV-18` independent implementation; fail-closed; `INV-19` no trust in client state; `INV-20` a read nonce is refused inside the validity window when the cache survived (`CRY-06`); `INV-24` a write is admitted only once per capability nonce bound to the request digest, or when the operation is idempotent by construction and keyed by the capability identifier, otherwise `deny` (`REV-09`); `INV-25` a receipt is never accepted as an authorization, a capability or a nonce (`RCP-08`) |
| Budget gate | `reserveBudget(requestDigest, worstCaseCost, budget) -> reservation \| refusal`; `reconcile(reservation, reportedUsage) -> released` — implemented in the inference proxy on the one D1 binding of `[D7]` | `INV-27` the check and the reservation are **atomic and precede the provider call**, so two concurrent requests cannot both pass on a stale counter; an unreadable or unwritable counter refuses the call (fail-closed, no provider call is attempted); the reservation equals the **maximum cost of that request** — the worst-case token price of the maximum admitted input plus the output cap — not a flat count of calls, and is released or reconciled against the provider's reported usage (`NFR-13`) |
| `KeyLifecycle` | `generateSessionKey() -> CryptoKey` (`extractable: false`); `issueSessionCertificate(sessionPublicKey, origin, action, exp)`; `signRevocationList(entries, issuerKey, kid, serial, issuedAt, nextUpdate, ttl)`; `verifyRevocationList(doc, pinnedKeys, lastSerial, now)` | `INV-21` the session private key is non-extractable and never serialised; `INV-22` no private key material in any repository, build or published artifact; `INV-23` the revocation list verifies over RFC 8785 canonical bytes against the pinned issuer key with a monotonic `serial` (`REV-07`, `REV-08`); **`INV-26` a session certificate authenticates a key and confers no permission — every protected operation still requires its own policy decision and its own explicit grant, and a freshly certified session with no grant is denied on every protected operation (`CRY-10`)** |

### 6.4.6 Proposed file and directory layout

This layout is a proposal for implementation; **only `plan.md` exists today**.

```text
/
├── plan.md                       # this document
├── constitution.md               # ratified v1, amended to v1.1 (deployment platform, storage binding of the single backend)
├── hackathon.md                  # official brief
├── README.md                     # written in T-052 (not now)
├── LICENSE, NOTICE               # written in T-052
├── docs/
│   ├── spec-baseline.md          # pinned spec commit and clause notes (T-000)
│   ├── threat-model.md           # actors, assets, boundaries, guarantees, limits (T-005, revised in T-043)
│   ├── contracts.md              # INV-# invariants and core contracts (T-006)
│   └── decisions.md              # decision log mirror, if it outgrows 6.11
├── core/                         # pure JS security library, zero OAW imports
│   ├── labels/
│   ├── policy/                   # synchronous deterministic mediate()
│   ├── crypto/                   # root of authority, pinning, chain validation (CRY-*)
│   ├── attenuation/
│   ├── revocation/
│   ├── receipts/                 # asynchronous signing, nonce commitments
│   ├── vault/                    # opaque references, render-time substitution
│   └── observability/
├── adapters/                     # OAW integration, instance surface only
│   ├── policy-source/
│   ├── enforcement/              # resolveRemote/resolveMcp, registry, window.fetch catch-all
│   ├── consent/
│   ├── delegation/
│   ├── llm-guard/
│   └── fail-closed/
├── scenario/
│   ├── origin-a/                 # wallet + inspector
│   ├── origin-b/                 # relocation service
│   ├── origin-c/                 # transport peer
│   ├── mcp-backend/              # serverless MCP tool, independent validation
│   └── fixtures/                 # synthetic data and declarations
├── tests/
│   ├── unit/  property/  integration/  e2e/  adversarial/  contract/
│   └── baseline/                 # reference runtime without our layer
├── scripts/
│   ├── conformance.mjs           # build_network --check, check_partner, validateNetwork, CORS probe
│   └── benchmark.mjs             # baseline vs layer differential
└── vendor/                       # pinned copies: spec, runtime bundle, official scripts
```

### 6.4.7 Integration strategy: attaching to the runtime without editing it (`[D3]`)

The first review assumed the layer could attach at `filterSlyData()` in `kernel.js` and at the
re-entry in `runner.js`. **That assumption is wrong** (`[O1]`): both are module-level
functions reached through ESM named import bindings and called as bare identifiers, namespace
objects and named bindings are read-only from outside, `kernel.filterSlyData = …` throws
`TypeError`, and it would be ineffective anyway because the call sites are bound at
instantiation. The table below is the corrected strategy. Every row that depends on a
reachable surface is a hypothesis until T-004 confirms it.

| Concern | Decision | Rationale |
| --- | --- | --- |
| Enforcement point | Wrap the **reachable instance surface**: `engine.resolveRemote`, `engine.resolveMcp`, `engine.registry` (`.set`/`.get` and the `.cache` map `origin::name -> Session`), `engine.sandbox` (`ToolSandbox.invoke`), `engine.actions` (`ActionRegistry.execute`), `engine.consent`, `engine.runtimeAllowedPeers`, `engine.top.{network, manifest, llm}`, `engine._compile` (`[O4]`) | These are plain writable instance properties/methods on the object `boot()` returns, so wrapping them edits no module (`[O2]`, `INV-14`); `[H2]` is that `registry.set` or `Session.invoke` observes and filters returned `sly_data` |
| Request and response catch-all | Wrap the global `window.fetch`: every outbound call in the runtime is a bare `fetch` (`remote.js` ×2, `mcp.js`, `llm.js`, `engine.js`, `sandbox.js`, `runner.js`, `action-transport.js`, and the LangChain bundle resolves it lazily) (`[O5]`) | Catch-all for requests and responses, but it **cannot see intent** — it mediates transport, not consent semantics (`MED-02`, `MED-06`); the wrapper must reproduce a readable `Response` body because `llm.js` `_readSse` consumes `resp.body.getReader()` (`MED-05`, `[H1]`) |
| Redirects | The catch-all issues requests with `redirect: "manual"` and treats any 3xx to a different origin as a **new destination** to re-evaluate (`MED-08`) | The specification requires it (`[SPEC]`, 6.2.7); the upstream runtime follows MCP redirects without review (`[O10]`) and the module cannot be patched (`[D3]`), so the defence lives in our wrapper and the residual is `[L18]` |
| Alternate channels | Enumerated in 6.8.2 with one declared disposition each: mediated, refused, or declared unmediated with a limit (`MED-09`, `[L19]`) | A channel nobody named is a bypass; the layer states what it cannot see rather than implying `[G8]` covers it |
| Consent | Replace `engine.onConsent`, `engine.onActionConfirm`, `engine.onLinkRequired` after `boot()`/`mountApp`; the official example site already reassigns `onConsent`/`onActionConfirm` after `boot()`, and `mountApp` writes each exactly once (`[O2]`) | **Dangerous default**: `requestConsent` returns `"allow"` when `typeof this.onConsent !== "function"` and returns `decision \|\| "allow"` for any falsy return (`[O3]`); the layer must install all three hooks and treat an unset or throwing hook as refuse (`INV-16`). Overriding `onActionConfirm` closes the `write` confirmation gap (SEC-12) without touching runtime source |
| Budget on decline | The consent hook must account for PR #154 ordering: `dispatchToolCall` consumes the remote budget **before** the card and calls `releaseRemoteBudget` on decline (`[O9]`) | A hook that returns `"decline"` must be aware of it; verified by probe `IT-MED-04` (`MED-04`) |
| Policy declaration | Additive keys in manifest/network artifacts, read by `adapters/policy-source` | Manifest parser keeps unknown keys and ignores them; the network parser is tolerant; nothing breaks `validateNetwork()` |
| Per-action labels | Reuse the existing `slyData: {reads, writes}` allow-lists and `mergeToolSlyData()`; `actions.module` + `registerActions(actions)` receives every website action execution and can inspect or mutate args or throw to refuse (`[O7]`) | Reuse existing state, do not re-implement it inline; note that a refusal there surfaces as a receipt with `status:"unknown"`, not a clean skip |
| Declarative control as a floor | Keep the runtime's own declarative controls: `manifestAllowsPeer` + `_assertAllowedPeer`, `allowedDownstreamSly`/`allowedUpstreamSly`/`allowedFromDownstreamSly`, `websiteToolRefusal`, `ActionRegistry.register` validation (`[O6]`) | They are partial — no content inspection, no visibility of LLM router calls, no stop of a same-origin MCP call — so they are a floor, and they are also what the baseline arm is allowed to use (6.8.4) |
| Peer identity | Derive from `links.json` symbolic refs and manifest peer declarations; origin-level `peer_policy.*` is a floor, not a substitute | `peer_policy.*` has no per-network identity and no flow model |
| Budget | Accept the hardcoded budgets as a design constraint and size the scenario to fit | `runTurn()` is not configurable per network except `max_steps` and `llm_config` |
| Upstream gaps | Close them in the adapter layer and cite issues #32, #63, PR #175 and PR #154 | Raises the value of the layer and proves the wrap is not cosmetic |
| Error policy | Any adapter failure becomes a refusal with a sanitised receipt | `[CONST §2.V]` |
| Fallback | If T-004 fails, use the ladder of 6.4.12 and **reopen `[D3]` with the owner before continuing** | `[D3]` is conditional on the proof of concept, not proven |

### 6.4.8 Alternatives considered and rejected

| Alternative | Why rejected |
| --- | --- |
| **Monkey-patch `filterSlyData()` / `dispatchToolCall()` at module level** | Impossible (`[O1]`): ESM named import bindings and namespace objects are read-only from outside, the functions are called as bare identifiers, and call sites bind at instantiation. Attempting it throws `TypeError` and would not affect the bound call sites |
| Fork the reference runtime and patch internals | `[D3]`: divergence from the reference runtime risks the Stage 1 gate and makes comparison with the baseline meaningless; an additive layer is auditable. (Reopened only by the 6.4.12 fallback ladder if the proof of concept fails) |
| Macaroons as the delegation token | Symmetric HMAC root key is shared with the verifier, so the serverless backend could mint tokens; `js-macaroon` was last published in 2022 (6.4.13) |
| SD-JWT + KB-JWT, ZCAP-LD, GNAP/OAuth Token Exchange + RAR, plain signed-JWT chains as the delegation token | Need an issuer or an authorization server (SD-JWT, GNAP), a JSON-LD context-resolution network dependency (ZCAP-LD), or have no attenuation semantics — a holder can drop links and re-sign (plain JWT chains). See 6.4.13 |
| Express policy in an external policy language (e.g. a declarative policy engine dependency or WASM) | `[D2]`: adds a dependency (needs owner authorisation), a build step, and hides the core's own semantics; the two-minute demo cannot show a policy-language runtime |
| Hand-rolled cryptographic token scheme | `[CONST §2.VII]`: prohibited; signatures must be verifiable independently with a standard implementation |
| Enforce by prompting the model | `[CONST §2.III]`: not a guarantee; prompt-injection immunity is explicitly out of scope |
| Put the policy engine in a `coded_tools` bundle | Runs in an isolated Web Worker with no network, no DOM, no imports and a 15 s timeout, one bundle per manifest — cannot intercept flows |
| Field allow-list plus consent dialogs only | Indistinguishable from same-hackathon prior art (TrustMesh per-field allowlists + SHA-256 digests; Peering static capability-surface analysis; TrustMesh A2A capability VCs + attenuation; Airlock; AgentGate ×2; Peerlock; BridgeCheck / Agent Atlas / Agentic Web Doctor) and fails SEC-04, SEC-05, CORE-05 |
| Server-side authorization service | Out of scope `[CONST §1]`; an authorization server is a dependency we do not control |
| LLM classifier as a guardrail | `[CONST §2.III]`; nondeterministic, unattributable, and untestable against a declared guarantee |
| Publish the core as an SDK now | `[D1]`/`[CONST §1]`: would compromise the product inside the budget |

### 6.4.9 Algorithms and strategies investigated

| Sub-problem | Strategy chosen | Prior art / source | Baseline | Complexity | Planned experiment |
| --- | --- | --- | --- | --- | --- |
| Labels and propagation | Information-flow label lattice with join/meet over value channels | Denning lattice model; CaMeL (arXiv 2503.18813); Fides (arXiv 2505.23643); Prompt Flow Integrity | Field-name allowlist (the runtime's `allow.*.sly_data`) | Join/meet O(k) over label dimensions | `PT-LABEL-*`: associativity, commutativity, idempotence, propagation |
| Policy decision | Pure function over declared policy + observed labels + destination + context, returning one of five decisions | AgentSpec (arXiv 2503.18666), AgentDojo/InjecAgent/AgentSecurityBench as benchmark families | Allowlist-only allow/deny | O(rules × context) over a small rule set | `UT-DEC-04`: decision stability and total coverage of the context space (example-based) |
| Delegation | Offline-verifiable attenuated authorization with caveats, monotone narrowing; candidate **Biscuit** (Ed25519/ECDSA-P256 root, offline append-only blocks, ambient facts supplied by the authorizer, revocation lists of block signature bytes) prioritized by **`[P6]` (approved conditional on the Phase 0 viability spike T-009)** with a minimal Ed25519 statement chain as the fallback the owner revisits | Capability attenuation; Biscuit; UCAN v1.0.0-rc; DelegateGuard; SPIDES; TrustMesh A2A (same hackathon); comparison in 6.4.13 | No delegation model in the runtime | Chain verification O(chain length); WASM cost if Biscuit | T-009 spike, **browser and backend**: bundle size, WebAssembly instantiation in a browser, verification inside the Cloudflare Worker/Function — the new dependency is **authorised by the owner and not installed yet** (installed when the spike task runs); `PT-ATT-01…03`, `IT-CRY-03`, `IT-CRY-04` |
| Revocation | **Signed static revocation list published by the issuing origin** (6.6.9): Ed25519 over the RFC 8785 canonical form by the issuer key, `kid` rotation, conditional fetch via `ETag`/`If-None-Match`, document `ttl`/`next_update` before HTTP cache headers, monotonic `serial`, entries as digests of random capability identifiers, publisher-declared `ttl`/`exp`, our own max-staleness policy profile, fail-closed on unknown state and on rollback; chain validity and status are separate predicates | `draft-ietf-oauth-status-list` §5.1/§13.7; W3C Bitstring Status List `ttl`; SD-JWT VC leaves status to verifier policy; UCAN requires a reachable revocation store | None | O(1) status lookup, O(n) list scan | `UT-REV-01`, `UT-REV-04`, `UT-REV-07`, `UT-REV-08`, `IT-REV-03`, `IT-REV-05`, `IT-REV-08`, `UT-REV-06` |
| Receipts | Canonical JSON (RFC 8785 JCS) + Ed25519 (RFC 8032) via WebCrypto; standard pure-JS implementation only where WebCrypto lacks Ed25519; **asynchronous** signing off the decision path; commitment to a random per-request nonce, never to a low-entropy value; 128-bit independent salt only where a salted disclosure is genuinely needed | RFC 8032, RFC 8785, RFC 9901 §4.2.1/§9.3; `[CONST §2.VII]`; `[P3]`; `RCP-01`…`RCP-05` | None | Sign/verify O(1) | T-003 browser support spike; `UT-RCP-01…03`, `IT-RCP-04`, `UT-RCP-05`, `UT-RCP-06` cross-verification browser ↔ Node |
| Information flow through the model | **Opaque references resolved at render time**: labelled values stay in a runtime-side vault, the model sees references and schemas only, model output inherits the join of the context label, context is minimised to predicates | Dual LLM pattern (`$VAR1`); Prompt Flow Integrity (data IDs + trusted `Dec`); Fides (hidden variable names expanded without further LLM queries, `output_type` lattice); CaMeL (interpreter renders values, not the planner) | The model receives values, or a field allowlist with no vault | Vault lookup O(1); redaction pass O(history) | `ADV-LLM-01`, `UT-LLM-02`, `ADV-LLM-03`, `UT-LLM-04`, `SEC-LLM-05`, `SEC-LLM-06` |
| Mediation of the runtime | Reachable instance-surface wrappers plus a `window.fetch` catch-all; declarative runtime controls kept as a floor | `[O1]`, `[O2]`, `[O4]`, `[O5]`, `[O6]` | Declarative-only control (partial) | One wrapper per wrapped surface | T-004 proof of concept; `IT-MED-01…06` |
| Provenance | Hash-chained receipts linking each decision to the prior one | Merkle/hash-chain logging practice | None | Append O(1), verify O(chain length) | `UT-RCP-02`: tampering the chain breaks verification |
| Observability hygiene | Sanitised record builder that admits label names only | `[CONST §2.VI]` | Runtime logs with payload content | O(fields) | `SEC-OBS-*`: leak scan on captured artifacts |

White-space claim (from verified competitive context): no same-hackathon entry combines
label-propagating information-flow control across browser peer-network hops,
offline-attenuable verifiable delegation, a deterministic policy engine with a stable
artifact format, and revocation semantics. The plan's differentiation rests on that
combination, not on any single component.

### 6.4.10 Technical justification

Deterministic code decides and the model proposes (`[CONST §2.III]`); the core knows nothing
of the demo (`[CONST §2.II]`); the runtime is not edited (`[D3]`, conditional on T-004); one
MCP peer validates independently (`[D4]`); pure JavaScript with no policy-language dependency
(`[D2]`); and the scenario fits the runtime's hardcoded budgets by design. The rejected shape
— start from a demo page and grow a policy engine into it — would have produced a monolith
that cannot satisfy the independent-test requirement of `[CONST §2.II]` and `[CONST §2.VIII]`.

### 6.4.11 Phase 0 mediation proof of concept (T-004) — the exact probes

The proof of concept is an executable artefact that runs against the **unmodified** runtime
module tree and must demonstrate mediation of (i) requests, (ii) responses, (iii) actions and
(iv) consent with **zero edits to the original runtime modules** (a checksum diff over the
imported module tree must be empty). It is a Phase 0 P0 task and precedes every core
implementation task.

| Probe | Surface wrapped | What it must demonstrate | Hypothesis closed |
| --- | --- | --- | --- |
| P-1 request | `engine.resolveRemote`, `engine.resolveMcp` wrapped to deny before any fetch | A refused destination produces **zero** fetches in the network log; the decision is taken before the request exists | `[H1]` |
| P-2 response | `engine.registry.set` (or `Session.invoke`) to observe and filter a peer's returned `sly_data` | A labelled field returned by a peer is filtered before it reaches agent context; the `.cache` map `origin::name -> Session` is the observation point | `[H2]` |
| P-3 action | `engine.onActionConfirm` replaced to force confirmation for `effect === "write"` | A `write` action cannot execute without the confirmation card, closing the known runtime gap without touching runtime source (SEC-12) | `[H2]` |
| P-4 consent and budget | `engine.onConsent` replaced returning `"decline"` | The turn declines **and** the remote budget is released (PR #154 ordering, `[O9]`); an unset hook is also shown to default to allow (`[O3]`) so the reason for installing all three is observed, not assumed | `[H3]` |
| P-5 LLM | `engine.top.llm` wrapped and `window.fetch` wrapped | The outgoing prompt is observable and can be refused; the SSE path still works because the wrapper returns a readable `Response` body (`[O5]`) | `[H1]` |

Acceptance: all five probes pass with an empty module-checksum diff, or the ladder of 6.4.12
is invoked. The PoC is the first thing that can turn any `[H#]` into evidence, and until it
runs no claim in this plan about mediation is demonstrated.

### 6.4.12 Fallback ladder if the proof of concept fails

`[D3]` (wrap, do not fork) is **conditional on the PoC**, not proven. If a probe fails, in
order:

| Step | Fallback | Effect on `[D3]` and on the constitution |
| --- | --- | --- |
| (a) | Re-probe with a different reachable surface on the same instance (e.g. `Session.invoke` instead of `registry.set`, or `engine.sandbox`/`engine.actions` instead of `onActionConfirm`) | None; still additive, no module edited |
| (b) | **Additive shim module at the same path**: the page loads `<script type="module" src="site.js">` then `await import("./runtime/index.js")` and all internal specifiers are relative (`[O8]`), so a wrapper module placed at the same path *would* be honoured — at the cost of changing the shipped file set (rename `kernel.js` to `kernel.orig.js` plus a shim) | Changes the shipped file set, which is in tension with `[CONST §3]` ("our layer is added on top of it rather than forking it") and with `[D3]`; **requires the owner's explicit authorisation and a recorded decision** before it is used |
| (c) | Mediate at the cohort boundary only: drop content-level mediation and keep only what declarative keys can express | Not acceptable as a security layer; recorded as a scope cut, not a fix |
| (d) | **Declarative-only plus hooks**: `allow.*.sly_data` field rules, `peer_policy.*`, `manifestAllowsPeer`, `websiteToolRefusal`, `ActionRegistry.register` validation (`[O6]`), plus the three consent hooks, with the core library still shipped and tested standalone | Preserves `[D3]` and `[CONST §3]` exactly, but gives up content inspection, LLM-router visibility and same-origin MCP coverage — and the differential against the baseline arm then has to be reported honestly as much smaller |

If (a) fails, the request to the owner is a **request to revise `[D3]`**: choose (b) with the
consequence above, or (d) with the reduced claim. Work on the documents of Phase 0 — the
threat model (T-005), the invariants and contracts (T-006), the deployment proof (T-007) and
the spikes (T-003, T-009) — may continue while the decision is pending, because they write no
core or adapter code. **No core implementation task and no adapter task starts until T-004
passes** (6.7.1): if the proof of concept fails, the work stops there and `[D3]` is revised
with the owner before anything else proceeds.

### 6.4.13 Delegation token comparison (verified findings)

| Candidate | Verdict | Verified finding |
| --- | --- | --- |
| **Macaroons** | **Reject** | Symmetric HMAC root key shared with the verifier, so the serverless backend could mint tokens; `js-macaroon` last published 2022 |
| **Biscuit** | **Best fit** | Ed25519/ECDSA-P256 root; offline append-only blocks where "adding a block can only restrict what a token can do, and never extend it" (Datalog checks only see facts from trusted scopes); authorizer-supplied ambient facts for audience, action and purpose; revocation lists of block signature bytes; available as `@biscuit-auth/biscuit-wasm` 0.6.0. **Cost**: a WASM bundle and a dependency **authorised by the owner** under `[D5]` and **not installed yet** (installation happens when T-009 runs) |
| **UCAN** | **Fits with caveats** | DID issuer; DAG of proofs; explicit attenuation rule; `with`/`can`/`nb`/`exp`/`nbf`/`nnc`; but the spec is at v1.0.0-rc and requires a revocation store that must be reachable ("fail-safe approaches are not suitable") |
| **SD-JWT + KB-JWT** | Design reference only | Needs an issuer and provides no third-party attenuation; used only as a reference for `cnf`, `aud` + `nonce` and decoy digests |
| **ZCAP-LD** | **Reject** | Draft, plus a JSON-LD context-resolution network dependency |
| **GNAP / OAuth Token Exchange + RAR** | **Reject** | Needs an authorization server; violates `[D2]`/`[D4]` |
| **Plain signed-JWT chains** | **Reject** | No attenuation semantics: a holder can drop links and re-sign |

The model to implement, whichever token carries it: **root of authority** is the issuing
origin's key pair; the **public key is distributed** at a `.well-known` URL on the issuing
origin and **pinned** by the verifier, with the trust-on-first-use limit stated honestly
(`[L14]`, `CRY-01`); **chain validation** replays to the root and verifies that each hop
narrows (`CRY-03`); the token is **bound** to recipient origin, action and purpose
(`CRY-04`); every authorization **expires** (`CRY-05`); **replay protection** uses a
per-invocation nonce/`jti` with a verifier-side seen-nonce cache inside the validity window,
and the plan states what a serverless function can actually keep — module-scope memory lost
on cold start, so best-effort and bounded by expiry (`[L16]`, `CRY-06`). Approved decision
`[D2]` keeps the policy engine itself in pure JavaScript; only the token verification may use
a vetted WASM implementation, and that is what `[P6]` proposes.

**Revision 5 reverses S-s.** `[P6]` is now **approved conditional on a bounded Phase 0
viability spike** and Biscuit is **prioritized**: the spike is restored as T-009 at **2.0 h**
covering **both sides of the boundary** — browser bundle size and WebAssembly instantiation,
and verification inside the Cloudflare Worker/Pages Function — and S-s is reversed in 6.7.2.
Installing `@biscuit-auth/biscuit-wasm` is a **new dependency**, and under `[D5]` and
`[CONST §3]` the owner has **authorised** it: it is **not installed yet**, and the install,
the lockfile entry and any bundle import happen when the spike task T-009 runs, not now
(R22, NFR-03). `[P6]` stays **conditional on the spike outcome** — browser **and** Cloudflare
backend verification. If the spike fails, the fallback is the minimal
Ed25519-signed statement chain (T-013, S-m) and the owner revisits `[P6]`.

---

## 6.5 AI Strategy

### 6.5.1 Division of responsibility

| Layer | Responsible for | Never does |
| --- | --- | --- |
| LLM (agent orchestration) | Proposing the next tool call, phrasing, choosing which peer to ask | Deciding whether data may cross, whether authority exists, whether an action is permitted (`[CONST §2.III]`) |
| Deterministic core + adapters | Every policy decision, redaction, consent gate, proof check, receipt | Compose free-text instructions, guess about semantics |
| MCP backend | Independent validation of the attenuated authorization and tool argument checks | Trust a client assertion |

### 6.5.2 Models and providers

**`[P2]` is approved for the funding model:** inference is **publisher-funded**, so a judge
needs no key. **No API key in the client, ever.** The provider key is held by the Cloudflare
Pages Function (`[P1]`, `[P2]`) as an **encrypted secret binding** that is readable only on
`context.env` inside the Function and never from the browser (`[O11]`, `[O15]`). Task T-008 in
Phase 0 (0.5 h) now only confirms the model choice and the cap values with the owner and
records them; the funding model itself is no longer open. Constraint: `llm_config` is
declarative per network; only `max_steps` and `llm_config` are per-network declarative —
everything else is hardcoded.

**`[P9]` — PROPOSED, not approved**: the research recommendation for the model and the budget,
recorded as a proposal for the owner:

| Item | Proposed value | Basis |
| --- | --- | --- |
| Primary model | `claude-haiku-5-5` at **$0.10 in / $0.50 out per million tokens** | list price; no measurement of ours exists |
| Fallback model | `openai/gpt-6-luna` at the **same list price** | list price; no measurement of ours exists |
| Budget | **$10 hard cap for the judging week**, **$2/day**, **$25 for the whole project** ($10 development + $10 judging + $5 buffer) | owner's arithmetic, quoted below |

**Arithmetic behind those numbers** (arithmetic on list prices, **not** a measurement; nothing
in this project has been run):

| Case | Working | Result |
| --- | --- | --- |
| One session | 5-turn session with 3 tool calls ≈ **8 model calls**, roughly **15,000 input / 1,800 output tokens** | ≈ **$0.0024** per session |
| Expected judging week | **200 sessions** | ≈ **$0.48** |
| High case | **1,000 sessions** | ≈ **$5.00** |
| Uncapped loop | **60 requests/min** with no cap | ≈ **$6 per hour**, ≈ **$147 per day** |
| Pure worst case with the caps | 16,000 input cap, 400 output cap, 10 requests/IP/min | ≈ **$0.0018 per request**, ≈ **$1.08 per hour per IP** |
| Botnet | stopped by the **atomic global daily counter** checked before every provider call | capped at **$2/day** |

The abuse-control stack that produces those caps, the Cloudflare Free-plan limits stated
honestly (`[O13]`) and the provider-side prepaid budget as the last backstop are recorded in
6.9.3 and required by `NFR-11`.

The model provider is a **declared recipient** under the disclosure policy (`LLM-05`): a
value that reaches the prompt has been disclosed to the provider. Local inference is the only
architecturally verifiable option; provider retention terms are contractual only.

### 6.5.3 Prompts and context

- Prompt text lives with the network definition and is versioned in git; the prompt version
  string is recorded in the receipt's policy identity so a decision can be traced to the prompt
  that produced the request.
- No security property is enforced in a prompt. The prompt states the task; the policy point
  decides (`[CONST §2.III]`).
- **Labelled values never enter the model context** (`LLM-01`). A labelled value stays in the
  runtime-side vault and the model receives an opaque reference token; the runtime substitutes
  the value at the render sink after a policy check there. Prior art for the mechanism: the
  Dual LLM pattern's `$VAR1`, Prompt Flow Integrity's data IDs with a trusted `Dec` at output,
  Fides' hidden variable names expanded "without any further LLM queries", CaMeL's interpreter
  rendering values instead of the planner.
- **Context minimisation** (`LLM-04`): send predicates, booleans and ranges rather than values
  (Fides' `output_type` lattice), use a per-call ephemeral context (PFI), keep the system
  prompt separated from untrusted data, and cap history.
- **Conservative propagation** (`LLM-03`): model output text inherits the join of the context
  label and is never treated as unlabelled; the invariant "no labelled literal in an outgoing
  prompt" is enforced at the `engine.top.llm` wrapper, and a redaction pass removes any
  labelled literal that entered history from a tool result.
- History is capped so that accumulation cannot silently reintroduce a value the vault
  withheld; the history cap is one of the residual-attack controls named in `LLM-06`.

### 6.5.4 Structured outputs

Tool calls are the structured output channel: the runtime validates invocation against the
declared schema; our adapter labels arguments before dispatch. Free-form model text is not a
label channel: labels do not track information embedded in free text, and we do not claim to
detect a value paraphrased or re-derived in free text — no paper does (`[L7]`, `LLM-06`). We
claim explicit secrecy for confidentiality and non-interference for integrity at **declared
sinks** only; not implicit-flow freedom (order, timing, whether a tool ran), not control-flow
integrity (our plan is the model's own tool-call sequence — Fides' dynamic planner, not
CaMeL's compiled plan), and not that a receipt proves nothing left through free text.
Residual attacks we state rather than hide: inference from predicates and field names, covert
signalling by placeholder choice, history accumulation, and template framing at the render
sink.

### 6.5.5 Validation, hallucination and uncertainty

- Any tool call that fails schema validation, references an undeclared tool, or names an
  unlisted destination is refused fail-closed with a receipt.
- Uncertainty in the model is handled by refusal at the policy point, not by asking the model
  to self-assess.
- A model that emits an unexpected tool call for a labelled field is defeated by the policy
  point; this is the `ADV-MODEL-01` adversarial test.

### 6.5.6 Retries, fallbacks, limits and cost

- No blind retry of a write: the spec requires confirmation and forbids retrying writes with
  unknown outcomes (`[HACK §Technical Requirements]` bullet 6). Retry policy is at most a
  single read retry, recorded in the trace.
- Budgets cap consumption per turn: 4 remote calls, 1 per peer, 24 agent calls, 90 s, depth
  5, concurrency 4, `callerMaxSteps()` default 12 (`[RT engine.js]`, `RemoteRegistry`).
- No RAG, no vector store, no embedding — the challenge has no mandatory dataset
  (`[HACK §Datasets & Resources]`) and the scenario is deterministic state.
- Caching: none planned; model output is not cached because a cache would weaken the
  "decisions are recomputed deterministically" property and is unnecessary at demo scale.
- Fallback if the model provider fails during judging: a scripted deterministic path through
the same policy point, so the security behaviour remains demonstrable
  (planned in T-032 as a degraded-mode switch, verified in `ADV-MODEL-01` if implemented).
- Cost is bounded before it is spent: `[P2]` is approved (publisher-funded), so the caps are
  mandatory rather than optional — a signed short-lived session token issued on page load,
  hard caps (max output **400** tokens, max input **16,000** tokens, max **8** turns and **6**
  tool calls per session), a per-IP counter, an atomic global daily counter checked before
  every provider call, a kill-switch flag and the provider-side prepaid budget as backstop
  (`NFR-11`, `NFR-13`, 6.9.3). The deterministic scripted path is the default once a cap is reached. The
  budget numbers themselves are `[P9]`, **proposed and not approved**.

---

## 6.6 Security & Reliability

### 6.6.1 Threat model (actors, assets, boundaries, guarantees, limits)

> **Status:** this table is a working draft. Formalising it — actors, assets, trust
> boundaries, attack surfaces, guarantees `[G#]` and limits `[L#]` — is task **T-005**, which
> precedes every implementation task, and it is revisited in the light of experimental results
> in task **T-043**. Nothing here is a demonstrated guarantee.

**Actors**

| Actor | Description | Trust level |
| --- | --- | --- |
| The person (principal) | Owner of the wallet and the policy | Trusted for policy authoring |
| Origin A agent | Runs in the person's browser | Semi-trusted; policy enforces |
| Origin B peer | Third-party site and agent, plus its MCP backend | Untrusted for disclosure; trusted only to be honest about its own identity, which the origin boundary pins |
| Origin C peer | Transport company | Untrusted for disclosure |
| Hostile peer network | Adversarial peer: tries to widen its permission, request a labelled field, or replay a receipt as a new authorisation | Hostile; must be defeated |
| **Model provider** | **A declared recipient under the disclosure policy** (`LLM-05`): sees the prompt and context sent to it. Trusted for availability only, not for confidentiality beyond what we send | **Untrusted recipient; retention terms are contractual only** |
| **Issuing origin as key holder** | Publishes its public key at a `.well-known` URL and its static revocation list | Trusted as the root of authority; its key is pinned on first use (`[L14]`) |
| **Verifier** | The browser core and the MCP validator | Trusted to enforce its own policy; its reach to the revocation source is bounded (`[L8]`) |
| Browser and extensions | Execution environment | Assumed out of our control: a compromised browser or extension is not protected against |

**Assets**: labelled personal data; the policy; the publisher root private key and each session's ephemeral private key; the **provider API key** of the publisher-funded inference proxy and the **spending budget** it draws on (`[P2]`); the verifiable receipt chain; authority (the authorization itself); the integrity of a decision and of the revocation list with its `serial`; the labelled-value vault; the remote budget; the sequence and timing of tool calls.

**Trust boundaries**: origin A ↔ origin B, origin A ↔ origin C, origin B ↔ its MCP backend,
browser ↔ model provider, verifier ↔ revocation source, verifier ↔ key-pinning endpoint,
session key ↔ the session-certificate endpoint on the serverless peer, browser ↔ the
publisher-funded inference proxy (a Cloudflare Pages Function, the only holder of the provider
key, `[P2]`). Each
crossing is a mediation point; every crossing is mediated by the policy point or by the MCP
validator (`[CONST §2.V]`) — subject to the feasibility finding in `[O1]` and the PoC. The
inference proxy is a **cost** boundary rather than a disclosure decision point: it enforces
caps (`NFR-11`), not policy, and it never makes a disclosure decision.

**Attack surfaces**: manifest of a peer (untrusted input, tolerated parse); network definition
of a peer (tolerant parse); tool arguments; return data from a peer; peer origin rename;
replayed receipt; replayed invocation nonce or write nonce; revocation unavailability,
staleness or rollback; a revocation list signed by the wrong key or served from a third-party
origin; a 302/307 redirect to an unpermitted origin; concurrent operations racing the budget
or the revocation state; an alternate channel outside the fetch catch-all; a private key
placed in a published artefact; error
messages; observability output; **the prompt and model context**; **the render sink that
substitutes a reference for a value**; **the fetch wrapper itself** (a catch-all is code the
attacker can try to reach); **the published inference endpoint** (a request crafted to exhaust
the daily budget, to forge or replay the short-lived session token, or to bypass a cap; `NFR-11`, `NFR-13`,
`INV-27`).

**Attack classes addressed**: unauthorised disclosure of a labelled field; privilege widening
by a peer; replay of a valid receipt or nonce as a new authorisation; downgrade by downgrading
a label; leak through logs/traces/errors/visualisations; a leak through the model context or a
receipt digest; leak through an "obvious" side channel we forgot to label; a peer that
misreports what it received; a stale or unreachable revocation source treated as valid.

### 6.6.2 Prompt injection and untrusted external content

- External content — manifest of a peer, network definition, tool result, peer text — is
  treated as data only, never as instruction. It is never passed to `eval`, never used to
  construct policy, never followed as a directive.
- Prompt injection is not claimed to be solved. A model that has been injected can request a
  labelled field; the policy point refuses it and emits the receipt (`ADV-MODEL-01`).
  `[CONST §1]` states this project is not a prompt-injection detector.
- Llama-style injection content in a peer's manifest cannot change our policy because policy is
  loaded from our own artifacts and the peer's fields are read as data.

### 6.6.3 Declared guarantees and limits (`[CONST §2.VIII]`)

**Every `[G#]` below is declared and not yet demonstrated.** None has a passing test today:
the project has not run. These are the coverage target — every one must have automated
positive and negative evidence before it is claimed anywhere.

| G# | Guarantee | Backing requirements | Demonstrated? |
| --- | --- | --- | --- |
| `[G1]` | Deny-by-default disclosure of labelled fields across origin boundaries | CORE-09, SEC-04 | **not yet demonstrated** |
| `[G2]` | Monotonic attenuation of delegated authority | CORE-04, SEC-05, CRY-02 | **not yet demonstrated** |
| `[G3]` | Deterministic enforcement by the runtime where the model cannot widen a permission | CORE-01, CORE-03, SEC-03 | **not yet demonstrated** |
| `[G4]` | Revocation that fails closed, with chain validity and status as separate predicates | CORE-05, SEC-07, REV-01…REV-09 | **not yet demonstrated** |
| `[G5]` | A verifiable receipt with provenance for every decision, recording label names and never values | CORE-06, SEC-10, CORE-08, RCP-01…RCP-08 | **not yet demonstrated** |
| `[G6]` | Destination and arguments shown before any write or irreversible action | SEC-12 | **not yet demonstrated** |
| `[G7]` | Observability artifacts never disclose protected information | CORE-07, SEC-09, RCP-03…RCP-05 | **not yet demonstrated** |
| `[G8]` | Complete mediation with no alternate route inside the controlled perimeter | SEC-06, SEC-07, MED-01…MED-09 | **not yet demonstrated** — and its feasibility is `[H1]`/`[H2]` until T-004; the declared unmediated channels are bounded by `[L18]`/`[L19]` |
| `[G9]` | Explicit secrecy of labelled values in the model context: no labelled literal leaves in a prompt, and model text carries at least the join of its context label | LLM-01…LLM-06 | **not yet demonstrated** — scoped to declared sinks; see `[L7]`, `[L13]` |

Limits, stated plainly and carried next to the claim:

| L# | Limit |
| --- | --- |
| `[L1]` | The system cannot guarantee the later behaviour of an untrusted external recipient once it has received information in cleartext |
| `[L2]` | The system cannot guarantee anything about any communication channel outside the mediation perimeter |
| `[L3]` | It is not prompt-injection immunity; a model can be manipulated, only the policy point is enforced |
| `[L4]` | Once data leaves the browser, the guarantee ends |
| `[L5]` | Nothing protects a compromised browser or browser extension |
| `[L6]` | The manifest and the network definition are public artifacts and MUST NOT be treated as confidential |
| `[L7]` | Labels do not track information embedded in the model's free text. We do not claim to detect a value paraphrased or re-derived in free text; we claim explicit secrecy and non-interference at declared sinks only |
| `[L8]` | **Revocation is enforced only by verifiers that consult the issuing origin's revocation source. A disconnected verifier cannot learn of a revocation it never sees and is bounded by the capability's expiry.** No global, immediate revocation is promised |
| `[L9]` | Ed25519 support in WebCrypto is not universal across browsers (see `[P3]`); one primary browser is supported and tested, others degrade gracefully (`[L17]`) |
| `[L10]` | A valid signature proves who said what, never that the decision was right (`[CONST §2.VII]`) |
| `[L11]` | Per-turn budgets are hardcoded; a scenario that does not fit is not defended by the layer |
| `[L12]` | A value placed in a prompt is disclosed to the model provider; provider retention is contractual only. Local inference is the only architecturally verifiable option (`LLM-05`) |
| `[L13]` | We do not claim implicit-flow freedom (order, timing, whether a tool ran), control-flow integrity (the plan is the model's own tool-call sequence), or that a receipt proves nothing left through free text. Residual attacks: inference from predicates and field names, covert signalling by placeholder choice, history accumulation, template framing at the render sink |
| `[L14]` | The issuing origin's public key is pinned on first use from a `.well-known` URL; a verifier that has never seen the origin cannot distinguish the real key from an attacker's on that first fetch (`CRY-01`) |
| `[L15]` | Fail-closed revocation has an availability cost: an unreachable, expired or `ttl`-less revocation list denies every authorization — a dead static file denies everything. This is an accepted trade-off (`REV-04`) |
| `[L16]` | **Replay protection is split by operation kind.** A **read** tolerates expiry-bounded replay: the seen-nonce cache lives in module scope in the stateless serverless function, is lost on cold start, and the risk window is therefore the validity window. A **write** does **not** tolerate that: it requires a reachable durable replay store or an operation idempotent by construction keyed by the capability identifier, and is otherwise denied (`REV-09`). A stateless function cannot prevent replay inside the validity window without one of those two mechanisms, so expiry is the outer bound of the risk (`CRY-06`, `REV-09`) |
| `[L17]` | One primary demo browser is supported and tested end to end; other browsers degrade gracefully and are not guaranteed |
| `[L18]` | The upstream runtime follows MCP redirects without review (`[O10]`) and its module cannot be patched (`[D3]`). The layer defends at its own fetch wrapper (`redirect: "manual"`, re-evaluate the new origin as a new destination, deny when unpermitted, `MED-08`); a request that does not pass through the wrapper, or a redirect inside the runtime's own transport path that our wrapper never sees, is unmediated — that residual is this limit (`[L2]`) |
| `[L19]` | **Declared unmediated channels.** The layer mediates or refuses what it can see (6.8.2 disposition table), but it does not intercept: the internal channels of the coded-tool sandbox worker; a navigation or form target followed outside our guard; a channel opened by code that captured a native constructor before the layer installed its guard; `WebSocket`, `EventSource`, `navigator.sendBeacon` and a form target where no guard is installed (P0 carries them as static disposition rows with this limit, S-o, not as executed tests); and any channel the scenario does not declare. No guarantee is claimed for a channel outside the mediation perimeter (`[L2]`) |
| `[L20]` | **The session certificate authenticates a key, not a person.** There is no account system and no user authentication (`[CONST §1]`), so any browser can obtain a short-lived, narrowly scoped certificate for its own session key. It binds the session key to the publisher root for one origin and one action within a short expiry; it grants nothing beyond that and proves nothing about who is behind the browser (`CRY-08`) |
| `[L21]` | Without a durable replay store (a database, out of scope by `[CONST §1]`), only writes that are **idempotent by construction and keyed by the capability identifier** can be performed; every other write is denied by construction (`REV-09`, S-k). The system therefore cannot perform an arbitrary write, and it says so instead of offering a best-effort window |
| `[L22]` | **Abuse control of the publisher-funded proxy is application-level, not a hard platform limiter** (`[P2]`, `[O13]`). On the Cloudflare Free plan, WAF rate limiting is **one rule with a 10-second window**, its counter **lags a few seconds** and is **per data centre**; Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan (and a Durable Object cannot be created inside a Pages project, `[O12]`). Turnstile has a free plan but is not integrated in P0 (S-w). What actually bounds the spend is the **atomic global daily counter checked before every provider call**, the hard caps of `NFR-11` and the **provider-side prepaid budget** as the last backstop. The residual is the seconds of counter lag inside a single day, not an uncapped loop — that residual is this limit. The D1 binding behind that counter is scoped by `[D7]` to consumption control, budget enforcement and abuse prevention: it holds the counters and the budget reservation ledger only — **never personal data, authorizations, credentials or conversations**, and it may not be extended to any other functionality without the owner's explicit approval — and its Free-tier limit of **100,000 row writes/day** (`[O12]`) is part of this limit |
| `[L23]` | **Cloudflare Free-plan quota is a stated limit, not an assumption of infallibility** (`[O11]`): Pages Functions count against the Workers quota — Free: **100,000 requests/day**, **10 ms CPU per invocation**, **50 subrequests per invocation** — and guardrail limits apply. A `launch-day` traffic spike, or an invocation whose signature verification or certificate issuance exceeds the 10 ms CPU budget, would fail closed at the platform edge. No measurement of the CPU cost of Ed25519 verification or of certificate issuance inside a Pages Function exists yet; `SUB-QUOTA-01` reports the counts and the CPU limit is named as a risk (R21), not as solved |

### 6.6.4 Guarantee-to-test matrix (planned, nothing run)

| Guarantee | Positive evidence | Negative evidence |
| --- | --- | --- |
| `[G1]` | `E2E-SCN-01` (allowed field crosses) | `E2E-SCN-02`, `IT-FLOW-01`, `ADV-PEER-01`, `IT-CRY-10` (a certified session with no grant is denied on every protected operation) |
| `[G2]` | `PT-ATT-01` (narrowing accepted) | `PT-ATT-02`, `PT-ATT-03`, `ADV-PEER-01`, `IT-CRY-03` |
| `[G3]` | `UT-DEC-02`, `UT-DEC-01` | `ADV-MODEL-01`, `IT-MED-01` |
| `[G4]` | `IT-REV-03` (active accepted) | `UT-REV-01`, `UT-REV-04`, `IT-REV-05`, `UT-REV-06`, `UT-REV-07`, `UT-REV-08`, `IT-REV-08`, `UT-REV-09`, `IT-REV-09` |
| `[G5]` | `UT-RCP-01`, `IT-RCP-04` | `UT-RCP-02`, `UT-RCP-03`, `UT-RCP-05`, `UT-RCP-06`, `IT-RCP-07`, `UT-RCP-08` |
| `[G6]` | `E2E-SCN-05` (confirmation shown) | `UT-ACT-01` (write without confirmation refused), `IT-MED-03` |
| `[G7]` | `SEC-OBS-01` clean trace | `SEC-OBS-02`, `SEC-OBS-03`, `SEC-LLM-05` |
| `[G8]` | `IT-CHOKE-01`, `IT-CHOKE-02`, `IT-MED-05` | `IT-FC-02`, `UT-FC-01`, `IT-MED-01`, `IT-MED-02`, `IT-MED-03`, `IT-MED-04`, `IT-MED-06`, `IT-MED-07`, `IT-MED-08`, `IT-MED-09` |
| `[G9]` | `ADV-LLM-01`, `UT-LLM-02` | `ADV-LLM-03`, `UT-LLM-04`, `SEC-LLM-05`, `SEC-LLM-06` |

### 6.6.5 Input and output validation

Every input is validated before use: manifest and network JSON (tolerant parse, then our own
shape checks on our fields); `links.json` (version and map shape); tool arguments (declared
schema); receipt bytes (canonical form, signature, digest). Outputs are validated before
emission: a payload is built only from fields the decision permits; an observability record is
built only from label names; an error message is constructed from reason codes and never
interpolates a value.

### 6.6.6 Credential management

Secrets live only in environment variables or the platform's secret store, never in the
repository or published artifacts (`[CONST §5]`, NFR-05). `.env` and `.env.*` are already
ignored (`.gitignore`). Published manifests carry `llm_config` with no key. The full key
lifecycle is the normative proposal of 6.6.10 (`CRY-07`…`CRY-09`): the **publisher root
private key** (Ed25519) is generated offline and lives only in the serverless platform's
secret store, injected as an environment binding at deploy time; the **ephemeral session
key** is generated in-browser with WebCrypto `generateKey` and `extractable: false` and is
kept as a non-extractable `CryptoKey` in memory or in an IndexedDB structured clone — never in
`localStorage` as bytes, never in a cookie, never in a URL. Shipping a private key in a public
artefact is forbidden and is a reviewable violation. A secret scan over the repository, the
build output, the published artifacts and the client bundles is part of the verification
command (`SEC-SECRET-01`).

The **provider API key** of the publisher-funded inference proxy (`[P2]`, approved) is in the
same category: an **encrypted binding readable only on `context.env`** inside the Cloudflare
Pages Function, injected at deploy time, never from the browser — no key in the client, ever
(`[O15]`, `CON-08`, `IT-PROXY-02`).

### 6.6.7 Failure handling and recovery

| Failure | Behaviour |
| --- | --- |
| Manifest or network unparsable | Refuse the turn, emit a sanitised receipt and a reason code, do not retry blindly |
| Peer origin unreachable or renamed | Refuse cross-origin call fail-closed, name the peer from `links.json`, no silent downgrade |
| MCP backend unavailable during judging | Documented degraded path: the browser-side decision stands, the independent validation cannot complete and the action is refused; a documented fallback host is listed in the README (see risk R4) |
| Revocation source unreachable, stale, rolled back or `ttl`-less | Status is unknown → refuse (`[CONST §2.V]`, `REV-08`). Accepted consequence `[L15]`: a dead static file denies everything while it is dead |
| Revocation list signed by the wrong key, served from a third-party origin, or an error body (404/500) | Never parsed as a list; refuse with a distinct reason code (`REV-07`) |
| Revocation list `serial` older than the last seen | Rollback → refuse (`REV-08`); the cache is not overwritten with the older list |
| A write arrives with no durable replay store and a non-idempotent operation | Refuse (`REV-09`, `[L21]`); a read may still proceed under expiry (`[L16]`) |
| The same nonce arrives with a different request digest | Refuse (`REV-09`); the digest is part of the nonce binding |
| A receipt is presented as an authorization, a capability or a write nonce | Refuse with a distinct reason code (`RCP-08`) |
| Two concurrent turns or parallel mediations of one capability | Budget never double-spent; the decision and the effect share one state snapshot, re-evaluated immediately before the effect; a state change in between denies (`MED-07`) |
| A 302/307 to a different origin (peer or MCP endpoint) | Treated as a new destination: re-evaluated and denied when the new origin is not permitted; `redirect: "manual"` at our fetch wrapper because the upstream runtime follows MCP redirects unreviewed (`MED-08`, `[O10]`, `[L18]`) |
| Ephemeral session key lost | Only that session is lost: a new session key is generated on load and re-bound (`CRY-09`) |
| Publisher root key lost or retired | Every chain under it is invalid; recovery is redeployment of a new root into the platform secret store plus re-issuance (`CRY-09`) |
| Revocation source answers `revoked` | Refuse with a distinct reason code; the chain may still verify — that is `REV-01`, not a contradiction |
| `onConsent`, `onActionConfirm` or `onLinkRequired` unset or throwing | The layer refuses (`[O3]`, `INV-16`); the runtime's own default would allow |
| A fetch the layer cannot attribute to a mediated intent | Refuse (`MED-06`) and record the reason code |
| Receipt signing fails or is slow | The decision stands and is enforced; the audit record is marked unsigned with a reason (`RCP-01`) |
| Peer-verifiable authorization cannot be produced or verified | Refuse (`RCP-02`) — a different case from a local receipt signing failure |
| Receipt verification fails | Refuse the operation and record the failure without the payload |
| Budget exhausted mid-turn | Surface the stop reason in the inspector; partial results are marked partial |
| Model provider error | Reason-coded refusal with a documented retry only for safe reads |
| Provider key missing, rotated or unreadable on `context.env` | No provider call is attempted; reason-coded refusal from the Function; the deterministic scripted path serves the turn (`[P2]`, `NFR-11`) |
| Inference request over a hard cap, over the daily counter, or with the kill switch on | Refused **before** any provider call, so it costs nothing; a reason code is returned (`NFR-11`, `UT-PROXY-01`) |
| The budget counter cannot be read or updated | The provider call is **refused, not attempted** (fail-closed, `NFR-13`, `INV-27`); a reason-coded refusal is returned and the deterministic scripted path serves the turn |
| Two concurrent inference requests compete for the same budget | The check and the reservation are one atomic operation made before either provider call, so they cannot both pass on a stale counter; the request that would breach the cap makes no provider call (`NFR-13`, `INV-27`, `IT-BUDGET-02`) |
| A session holds a valid certificate and no grant | Denied on every protected operation; the certificate itself confers nothing (`CRY-10`, `INV-26`, `IT-CRY-10`) |

### 6.6.8 Traceability of results and evidence

Every decision is recorded with its receipt identity, policy identity, label names and
outcome; the inspector shows the flow per hop. Evidence for a claim is a reproducible command
plus its observed output stored in the repository's evidence record; each record states what
was checked, on which candidate and in which environment (`[CONST §4]`). Evidence that does
not exist is recorded as missing, not implied.

### 6.6.9 Revocation list: publication, authentication and update — normative proposal (`REV-07`, `REV-08`)

Revision 2 fixed the *semantics* of revocation (`REV-01`…`REV-06`) and left the document, its
authentication and its update path abstract. This subsection concretises them as a short
normative proposal binding on **our own issuer and our own verifier**. It claims nothing about
any specification: no standard read for this plan fixes a staleness bound, and the freshness
rule below is **our verifier policy profile, not a normative requirement**.

- **Who publishes and where.** Each issuing origin publishes **its own** list at a `.well-known`
  path on that origin — `/.well-known/agent-sovereignty-revocation.json` — as a static file
  served over HTTPS with CORS. A verifier consults the list of the issuer of the capability's
  **root key** and never a third party's list: no aggregator, no cross-origin list pointer.
- **Content and authentication.** The document is signed (Ed25519) with **the same issuer key
  that roots the delegation chain** (`CRY-01`), so authenticity derives from the chain the
  verifier already trusts and no new trust anchor is introduced. The verifier pins the issuer
  public key, resolves it by `kid` for rotation (`CRY-09`), and verifies the signature over the
  **RFC 8785 JSON Canonicalization Scheme** serialisation. The document carries `issuer`, `kid`,
  `version`/`serial` (monotonic), `issued_at`, `next_update`, `ttl` and `entries[]`. Each entry
  identifies a revoked capability by the **hash of its random identifier** — never by anything
  derived from a subject or from a low-entropy value, because that would be enumerable, and
  never by a protected field value (`RCP-03`).
- **Update mechanism.** The issuer rewrites the static file. The verifier fetches it with a
  conditional request (`ETag` / `If-None-Match`) and honours the document's `ttl` / `next_update`
  for caching, prioritising the document's own `ttl` over HTTP cache headers. The verifier MUST
  NOT treat the body of an error response as a list.
- **Freshness rule — our verifier policy.** A list is usable inside a maximum-staleness bound
  that the policy document declares as a number (with the non-normative note attached, as in
  `REV-03`); a list past that bound, or one without a `ttl`, **denies**.
- **Failure behaviour.** Unreachable, signature invalid, `serial` older than the last seen,
  expired beyond the staleness bound, or missing `ttl` → `deny` (fail-closed), with the
  availability consequence already recorded as `[L15]` and the rollback rule as `REV-08`.
- **Who fetches.** The browser-side verifier and the serverless MCP backend both fetch the same
  list; the backend caches within `ttl` and re-validates the signature on every use. Neither
  fetches any list other than the issuer's own.

### 6.6.10 Key lifecycle: generation, custody, storage and binding — normative proposal (`CRY-07`, `CRY-08`, `CRY-09`)

- **Roles.** The **publisher root key** (Ed25519) roots the delegation chain and signs the
  revocation list. Each browser session holds an **ephemeral session key**, generated on load.
- **Generation.** In the browser via WebCrypto `generateKey` with `extractable: false`, so the
  private `CryptoKey` is never exportable to bytes. Standard implementations only — no in-house
  cryptography (`[CONST §2.VII]`).
- **Custody.** The publisher root private key is generated offline and lives only in the
  serverless platform's secret store, injected as an environment binding at deploy time. It
  never enters the repository, a build artefact, a published manifest or a client bundle.
  **Shipping a private key in a public artefact is forbidden and is a reviewable violation**
  (`SEC-SECRET-01`).
- **Storage.** The ephemeral session key is kept as a non-extractable `CryptoKey` in memory or
  in an IndexedDB structured clone; never in `localStorage` as bytes, never in a cookie, never
  in a URL.
- **Binding the session key to the root.** Because there is no account system (declared out of
  scope, `[CONST §1]`), the backend issues a short-lived, narrowly scoped **session certificate**
  binding the session public key to the publisher root, over a **single endpoint on the
existing serverless MCP peer** (`[P8]`, **approved conditional on `CRY-10`**: obtaining a
certificate must never by itself confer any permission over a protected resource). **Honest
limit (`[L20]`):**
  this authenticates the key, **not the person**. There is no user authentication, so the
  certificate is scope-limited (one origin, one declared action) and short-lived, and it
  confers no authority a policy rule has not already granted: **every protected operation still
  requires its own policy decision and its own explicit grant (`CRY-10`, `INV-26`)**.
- **Rotation, loss, revocation.** `kid`-based rotation with overlapping validity; loss of the
  ephemeral session key costs only that session; loss of the publisher root key invalidates
  every chain under it, and the recovery step — generate a new root offline, redeploy it into
  the platform secret store, publish the new public key and re-issue — requires redeployment
  (`CRY-09`).
- **What is verifiable by whom.** The MCP backend verifies signatures with **public keys only**;
  it never holds a private key for the browser's session. The browser holds only its own
  ephemeral private key and the pinned public keys.

---

## 6.7 Implementation Roadmap

Phases produce an executable path as early as possible, start with conformance
(`[CONST §2.I]`), and immediately follow it with the two gates that decide whether anything
further is worth building: the **mediation proof of concept** (`T-004`) and the **threat
model, invariants and contracts** (`T-005`, `T-006`). Task IDs are unique. Effort is in
effective hours.

The **P0 MVP is 70.0 h**. With a 7.0 h contingency reserve and 4.0 h reserved for branch
review and the owner's approvals, total commitment is **81.0 h inside the 70–90 h window**,
leaving **9.0 h of headroom** at the top of the range (6.7.3). P1 (16 h) and P2 (9 h after T-201 was retired) are explicitly beyond that budget and run only if the P0
track finishes ahead of the deadline. **No individual estimate was lowered to fit a number**:
the revision-2 saving came from the concrete scope simplifications S-a…S-j of 6.7.2, the five
revision-3 adjustments (T-018, T-019, T-026, T-027, T-028, T-035) were funded by S-k…S-n, the
5.0 h reduction of revision 4 came from S-o…S-v of that same section, and **revision 5 schedules
5.0 h of new work** for the owner's approved decisions — the restored `[P6]` spike on both
sides of the boundary (+1.5 h on T-009), the `[P2]` inference proxy with its abuse controls
(T-036, +2.0 h), the `[P3]` compatibility test (+0.5 h on T-003), the `[P4]` pin record (+0.5 h
on T-000) and the `[P8]` no-grant test (+0.5 h on T-028) — **funded by the declared
simplifications S-w and S-x of 6.7.2**, never by lowering an estimate on unchanged scope.
This revision adds **+1.0 h** for the atomic, pre-call, fail-closed, cost-aware budget
enforcement of `NFR-13`/`INV-27` (T-036, 2.0 → 3.0 h), funded by the declared simplification
**S-y** of 6.7.2 (T-000, 2.5 → 1.5 h), so the P0 total stays at **70.0 h** — again without
lowering an estimate on unchanged scope. No
mandatory test
block of `[CONST §4]` is dropped — the whole security core, the OAW adapters, independent
validation in the MCP backend, invariant and property-based testing for the label algebra and
attenuation, and the critical security flows as end-to-end tests all remain.

The number of origins stays **three** throughout. Nothing in this roadmap reduces it.

Checkbox convention: `- [ ]` pending; `- [x]` completed only with evidence and owner approval
of the merged branch (`[PROMPT §9]`).

### Milestones

| Milestone | Target | Content | Gate |
| --- | --- | --- | --- |
| M0 — Feasibility and conformance baseline | 2026-12-20 | Phase 0 | Three origins publish a valid manifest, network and links; official scripts pass; the mediation PoC passes with an empty module-checksum diff **or** the work stops at gate G0 and `[D3]` is revised with the owner via 6.4.12 (6.7.1); threat model, invariants and contracts frozen; one origin is publicly reachable with CORS and HTTPS proven |
| M1 — Core library green | 2026-12-29 | Phase 1 | Core suite including the property tests for label algebra and attenuation passes headless in Node |
| M2 — Mediated end-to-end path | 2027-01-05 | Phases 2–3 | A real three-origin turn fits the hardcoded budgets, carries a real transitive delegation chain A→B→C with an actual attenuation and a denied onward flow, and is receipted |
| M3 — Evaluation evidence | 2027-01-08 | Phase 4 | Adversarial suite + comparable-configuration baseline-vs-layer benchmark run and recorded; threat model revised; traceability matrix populated |
| M4 — Deployment freeze | 2027-01-09 | T-050…T-052 | All three public origins reachable, artifact digests recorded |
| M5 — Submission | 2027-01-10 / 2027-01-11 12:00 CET | T-053…T-055 | Devpost submission complete with reserve before the 17:00 deadline |

The holiday period is inside M1–M2. If owner availability in that window is lower than the
70–90 h estimate assumes, the fallback is to protect M2 and drop P1/P2 entirely (R6) — never
to reduce the number of origins.

### 6.7.1 Dependency graph and gates

**`T-004` is a mandatory, blocking prerequisite.** No core implementation task may start
until `T-004` passes: the gate holds back every core, adapter and scenario implementation task
— `T-010`…`T-017`, `T-018`, `T-019`, `T-020`…`T-025`, `T-026`…`T-028`, `T-030`…`T-036`,
`T-040`…`T-043` and, through `T-034`, `T-050`…`T-051`. Tasks that write no core or adapter
code may proceed in parallel (T-005, T-006, T-007, T-009). In addition, no core implementation
task starts before the threat model, the invariants and the core contracts exist (`T-005`,
`T-006`). **`T-009`'s dependency is authorised by the owner and its installation is deferred
to that task** (`[D5]`, `[CONST §3]`, `[P6]`): `@biscuit-auth/biscuit-wasm` is **authorised**,
nothing is installed now, and the install, the lockfile entry and any bundle import happen
only when the spike task runs (R22). **If `T-004` fails, the work
stops:** the 6.4.12 ladder runs and `[D3]` is revised
with the owner before anything else proceeds.

```mermaid
flowchart LR
  T000["T-000 spec baseline"] --> T001["T-001 three-origin skeleton"]
  T000 --> T005["T-005 threat model, G#, L#"]
  T000 --> T009["T-009 Biscuit spike (dependency authorised by the owner; installation deferred to the task)"]
  T001 --> T002["T-002 conformance harness"]
  T001 --> T004["T-004 mediation PoC"]
  T001 --> T007["T-007 early public deployment proof"]
  T003["T-003 Ed25519 compatibility test"] --> T015["T-015 receipts"]
  T005 --> T006["T-006 invariants + core contracts"]
  T006 --> T010["T-010 label algebra"]
  T006 --> T012["T-012 crypto trust model"]
  T004 --> G0{"Gate G0 (blocking): T-004 passed"}
  T005 --> G1{"Gate G1: threat model + contracts"}
  G1 --> T010
  G1 --> T012
  G0 --> T010
  G0 --> T012
  T010 --> T011["T-011 mediate()"]
  T012 --> T013["T-013 attenuation"]
  T011 --> T013
  T013 --> T014["T-014 revocation"]
  T014 --> T018["T-018 signed revocation list + update"]
  T013 --> T019["T-019 write replay protection"]
  T015 --> T019
  T011 --> T015
  T011 --> T016["T-016 observability"]
  T010 --> T017["T-017 opaque-reference vault"]
  T011 --> T017
  G0 --> T021["T-021 mediation adapter"]
  T011 --> T020["T-020 policy source"]
  T020 --> T021
  T021 --> T022["T-022 consent adapter"]
  T021 --> T026["T-026 redirects + channels"]
  T021 --> T027["T-027 concurrency"]
  T022 --> T027
  T013 --> T028["T-028 key lifecycle"]
  T021 --> T028
  T013 --> T023["T-023 delegation adapter"]
  T021 --> T023
  T021 --> T024["T-024 fail-closed"]
  T017 --> T025["T-025 LLM guard adapter"]
  T021 --> T025
  T023 --> T030["T-030 fixtures"]
  T030 --> T031["T-031 origin A + inspector"]
  T015 --> T032["T-032 origin B + MCP"]
  T024 --> T032
  T030 --> T032
  T032 --> T035["T-035 session cert + idempotent write"]
  T022 --> T033["T-033 origin C + fixed path"]
  T031 --> T034["T-034 E2E + transitive chain"]
  T032 --> T034
  T035 --> T034
  T033 --> T034
  T034 --> T040["T-040 adversarial harness"]
  T034 --> T041["T-041 comparable baseline"]
  T040 --> T042["T-042 regression + traceability"]
  T041 --> T043["T-043 threat model revision"]
  T042 --> T043
  T004 --> T008["T-008 model + cost caps"]
  T008 --> T036["T-036 inference proxy + abuse caps"]
  T032 --> T036
  T036 --> T034
  T007 --> T050["T-050 deploy three origins"]
  T034 --> T050
```

**Gates.** `G0` (after T-004) is a **blocking** gate: mediation of requests, responses, actions
and consent is proven with zero edits to the original runtime modules, or the work stops — the
6.4.12 ladder runs, `[D3]` is revised with the owner, and nothing else (core, adapter, scenario,
evaluation or deployment) proceeds until the owner has decided. No core implementation task may
start until `G0` passes. `G1` (after T-005/T-006): the
threat model, `[G#]`/`[L#]`, `INV-1…27` and the core contracts exist as documents and types,
and no core implementation starts before them because the mechanisms are written to satisfy
them, not the other way round. `T-043` revisits the threat model in the light of the
experimental results from Phase 4.

### Phase 0 — Conformance, feasibility proof, threat model and contracts (15.5 h)

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-000 | Pin the spec baseline and vendor the official scripts and runtime into `vendor/`, recording the commit. **`[P4]` is approved and the pin is recorded here and copied into `docs/spec-baseline.md`**: opening-of-submissions state `fd872b9221aeb8ff762b75a5badbf84b23c133cc` (2026-11-10T15:50:31Z, blob declares `MVP Profile 0.2 \| 6 November 2026 \| Cognizant AI Lab` — **the normative baseline every `[SPEC §…]` citation resolves against**), current text `a0ceda34e4f2e653223e13e63282abc9b60eaf7c` (2026-11-19T03:32:01Z, `MVP Profile 0.3 \| 18 November 2026`, the commit where 0.2 became 0.3, diff reportedly link and typo fixes only), first introduction of the file `a793734868a98ad0cf9d26ef3f3ee6596059e3dc` (2026-11-09, profile 0.2), repository `main` HEAD at time of reading `5aa9057dbef821083660eedae26ed507f7c16784` (2026-12-15, spec blob identical to `a0ceda34`); the blob URL form is recorded in the header table | P0 | — | 1.5 | `docs/spec-baseline.md` with the immutable baseline commit, the four SHAs recorded verbatim with their dates, the blob URL form, clause notes **for the clauses this plan cites** read **at `fd872b92`** (S-y: a bounded inventory, not an exhaustive read of the specification), and the runtime plus `build_network.mjs --check` and `check_partner.mjs` available locally (`serve_site.mjs` is not vendored, S-y) | Node 22+ runs both scripts; the pinned commit and its blob URL form are recorded in `docs/spec-baseline.md`; every `[SPEC §…]` citation in the plan is resolved against `fd872b92` or declared as still unnumbered (6.2.7) |
| T-001 | Three-origin static skeleton: manifest, `<network>.network.json`, `links.json`, runtime copied per site into `<site>/runtime/` | P0 | T-000 | 1.5 | Three locally served origins, each with a valid manifest and one minimal network | CON-01…CON-04, CON-11 checks pass locally; `links.json` version 1 resolves; origins distinct (all three) |
| T-002 | Conformance harness `scripts/conformance.mjs`: `build_network.mjs --check`, `check_partner.mjs`, `validateNetwork()` smoke and the unknown-key tolerance check. **S-u drops the local manifest/CORS/HTTPS probe from this harness**: HTTPS and real CORS cannot be proven on a local static server, and the live probes `CT-MAN-01`/`CT-SEC-01` run on real origins in T-007 and T-050 | P0 | T-001 | 1.0 | One command prints pass/fail for the offline CON checks (build, partner, `validateNetwork()` smoke, unknown-key tolerance) | Command exits non-zero on a deliberately broken manifest (self-test); CON-06 is proven live in T-007/T-050 |
| T-003 | **Ed25519 WebCrypto compatibility test** for `[P3]` (approved, **conditional on this test**): probe WebCrypto Ed25519 in the target browsers and record the **support floor** already noted (`[L9]`, one primary browser, `[L17]`/S-j). A standard fallback implementation is added **only if** this test shows it is required. **S-t is reversed**: the size and cost of a standard pure-JS implementation are recorded so the conditional branch can be decided and scheduled, **not** installed — installing one is a new dependency needing the owner's explicit authorisation under `[D5]` | P0 | — | 1.5 | Evidence record of which browsers support WebCrypto Ed25519, the declared support floor, and — only if the test shows the fallback is required — the measured cost of a standard implementation as a decision package | Evidence recorded; `[P3]`'s condition is either satisfied (native WebCrypto suffices, no fallback added) or the fallback is requested from the owner with its size, cost and licence; nothing is installed without that authorisation |
| **T-004** | **Mediation proof of concept on the unmodified runtime: the five probes P-1…P-5 of 6.4.11 (pre-deny at `resolveRemote`/`resolveMcp`; observe and filter returned `sly_data` at `registry.set`/`Session.invoke`; force `onActionConfirm` for `effect === "write"`; `onConsent` declining with the budget released; prompt and SSE observation at `engine.top.llm` and `window.fetch`)** | P0 | T-001 | 4.0 | A runnable PoC plus a recorded result table for P-1…P-5 and an empty checksum diff over the runtime module tree | All five probes pass with **zero edits to the original runtime modules**, or the 6.4.12 ladder is invoked and `[D3]` is reopened with the owner (`[H1]`–`[H3]` resolved) |
| **T-005** | **Formalise the threat model: actors, assets, trust boundaries, attack surfaces, guarantees `[G#]`, limits `[L#]` (extends 6.6.1/6.6.3)** | P0 | T-000 | 1.5 | `docs/threat-model.md` with an explicit guarantee and limit list, every `[G#]` marked not yet demonstrated | Every `[G#]` names its backing requirements and a planned test; every `[L#]` is stated next to the claim it bounds |
| **T-006** | **Freeze the invariants `INV-1…27` and the core contracts (`Label`, `Capability`, `PolicyDecision`, `MediationRequest`, `MediationResult`, `Receipt`, `BudgetGate`, `KeyLifecycle`, including `INV-26` on `CRY-10` and `INV-27` on the atomic, fail-closed, cost-aware budget gate `NFR-13`) before any mechanism is written** | P0 | T-005 | 1.0 | `docs/contracts.md` plus the contract types in `core/` with no implementation yet | Contracts precede their mechanisms; no core implementation task predates this one (checked in the dependency graph 6.7.1) |
| **T-007** | **Early public deployment proof: deploy one origin publicly and prove CORS and HTTPS early, not in the last week** | P0 | T-001 | 1.0 | One origin publicly reachable over HTTPS with CORS headers, before any core work | `CT-MAN-01` and `CT-SEC-01` probes pass on the live origin; host choice `[P1]` exercised with the owner |
| **T-008** | **Confirm the model and the cost caps** (`[P2]` approved: publisher-funded, no key in the client, provider key only on `context.env` in the Pages Function; `[P9]` proposed: primary/fallback model, $10 judging-week hard cap, $2/day, $25 project budget): record the model choice, the cap values and the key-custody path | P0 | T-004 | 0.5 | The provider mode, key custody and cap values recorded; the `[P9]` package ready for the owner | Decision recorded before any adapter or scenario task depends on the provider; `[P9]` is not treated as approved anywhere (`NFR-11`) |
| **T-009** | **Delegation-token viability spike for `[P6]` (approved conditional on this spike), on BOTH sides of the boundary**: with `@biscuit-auth/biscuit-wasm`, check the browser bundle size, WebAssembly instantiation in a browser, and verification inside the Cloudflare Worker/Pages Function; record the licence and the `[D5]` authorisation record. **AUTHORISED BY THE OWNER AND NOT INSTALLED YET**: `@biscuit-auth/biscuit-wasm` is a **new dependency** authorised under `[D5]` and `[CONST §3]`; it is **not installed now** — the installation, the lockfile entry and any bundle import happen when this task runs, so nothing is installed before it. **S-s is reversed** (6.7.2) | P0 | T-000 | 2.0 | Licence record, the recorded `[D5]` authorisation and the measured browser bundle size, browser instantiation result and Function-side verification result, as a pass/fail viability verdict for `[P6]` — **browser and Cloudflare backend** both required | The dependency is installed only inside this task under the recorded authorisation (`[D5]`, R22); `[P6]` stays conditional on the spike outcome: if the spike passes, Biscuit is adopted as proposed by `[P6]`; if it fails, the fallback is the Ed25519-signed statement chain of T-013 (S-m) and the owner revisits `[P6]` |

- [ ] T-000
- [ ] T-001
- [ ] T-002
- [ ] T-003
- [ ] T-004
- [ ] T-005
- [ ] T-006
- [ ] T-007
- [ ] T-008
- [ ] T-009

### Phase 1 — Security core, pure JavaScript (17.5 h)

Gate `G0` (T-004) is blocking: no task in this phase starts until T-004 has passed (6.7.1).

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-010 | Label algebra: join, meet, propagation, label comparison | P0 | T-006 | 2.5 | `core/labels` with the label lattice | `PT-LABEL-01…04` pass (associativity, commutativity, idempotence, derived-label ≥ join) — the **only** property-based block besides attenuation |
| T-011 | Synchronous deterministic `mediate()` with the five-decision set and deny-by-default, returning a `MediationResult`; receipt handling split out to T-015 (`RCP-01`) | P0 | T-006, T-010 | 3.0 | `core/policy` returning one of `allow`/`deny`/`redact`/`require_consent`/`require_proof`, a reason code and the labels involved | `UT-DEC-01`, `UT-DEC-02`, `UT-POL-01`, `UT-DEC-04`, `UT-POL-02` pass; an injected failing signer changes nothing in the result |
| **T-012** | **Crypto trust model formalisation: root of authority, `.well-known` key pinning with the TOFU limit, chain validation, binding to origin/action/purpose, expiry, nonce/replay — written before any authorization code** | P0 | T-006 | 1.0 | `core/crypto` contract and the trust-model section of `docs/contracts.md`; the `[P6]` decision package | The model is written down before T-013 implements it; `[L14]`/`[L16]` carry its limits; `UT-CRY-01`, `UT-CRY-05` specified |
| T-013 | Attenuation operator: narrow-only authorizations, offline chain verification, one fixed attenuation hop on the A→B→C path (`CRY-02`, `CRY-03`) | P0 | T-012, T-011 | 2.5 | `core/attenuation` with monotonic narrowing | `PT-ATT-01…03` pass; a generated widening attempt is refused in every case; `IT-CRY-03` specified |
| T-014 | Revocation: static list from the issuing origin, publisher-declared `ttl`/`exp`, declared max-staleness policy profile, chain validity vs status at time T, fail-closed on unknown state, expiry and clock skew (`REV-01`…`REV-06`) | P0 | T-013 | 1.5 | `core/revocation` with the two separate predicates | `UT-REV-01`, `UT-REV-04`, `UT-REV-06` pass; a stale, `ttl`-less or unreachable list yields refusal; the staleness bound is documented as our policy profile |
| T-015 | Receipts: canonical JSON, **asynchronous** Ed25519 sign/verify, provenance chain, independent verifier, random per-request nonce commitments, no low-entropy digests (`RCP-01`…`RCP-05`) | P0 | T-003, T-011 | 2.0 | `core/receipts` verifiable in browser and Node | `UT-RCP-01…03`, `UT-RCP-05`, `UT-RCP-06` pass; a receipt signed in Node verifies in the browser and vice versa; a signing failure leaves the decision enforced and marks the record unsigned |
| T-016 | Redaction-safe observability model | P0 | T-011 | 1.0 | `core/observability` emitting label names only | `SEC-OBS-01` clean; deliberate value injection into a record fails the sanitizer |
| **T-017** | **Opaque-reference vault and conservative label propagation for the model context (`LLM-01`…`LLM-04`, `LLM-06`): labelled values stay runtime-side, the model sees references and schemas, output inherits the join of the context label, context minimised to predicates** | P0 | T-010, T-011 | 1.5 | `core/vault` with reference tokens, render-time substitution after a policy check at the sink, and a redaction pass for labelled literals in history | `UT-LLM-02`, `UT-LLM-04` pass; rendering a reference of a refused value is refused at the sink; a labelled literal in history is redacted, not sent |
| **T-018** | **Signed revocation list and its authenticated update** (6.6.9): sign the list with the issuer key over the RFC 8785 canonical form, publish it at `/.well-known/agent-sovereignty-revocation.json` on the issuing origin, revalidate with `ETag`/`If-None-Match`, honour the document's `ttl`/`next_update` before HTTP cache headers, reject an error body as a list, reject a rollback (`serial` older) and a stale list; entries are digests of random capability identifiers (`REV-07`, `REV-08`). Simplification S-l: one issuing origin, one static file | P0 | T-014 | 1.5 | `core/revocation` list publisher and verified fetcher, shared by the browser verifier and the MCP backend | `UT-REV-07`, `UT-REV-08` pass; a list signed by another key, from a third-party origin, with an older `serial`, past `ttl`, or without `ttl` yields `deny` with a distinct reason code; `IT-REV-08` passes in browser and backend |
| **T-019** | **Write replay protection** (`REV-09`, `RCP-08`): the single-use nonce bound to the request digest; a write is admitted only when the operation is idempotent by construction and keyed by the capability identifier (S-k: no durable store, a database is out of scope by `[CONST §1]`); any other write is denied; reads keep the expiry-bounded rule of `CRY-06` | P0 | T-013, T-015 | 1.0 | `core/policy` write gate plus the request-digest nonce binding | `UT-REV-09` passes: a replayed write has exactly one effect, a nonce with a different digest is refused, a non-idempotent write is denied; `UT-RCP-08` passes: a receipt presented as an authorization, a capability or a nonce is refused |

- [ ] T-010
- [ ] T-011
- [ ] T-012
- [ ] T-013
- [ ] T-014
- [ ] T-015
- [ ] T-016
- [ ] T-017
- [ ] T-018
- [ ] T-019

### Phase 2 — Adapters over the reference runtime (14.0 h)

Gate `G0` (T-004) is blocking and precedes this phase: **no task in this phase starts until
T-004 has passed** (6.7.1). Every task here attaches to the reachable instance
surface or to `window.fetch`; none patches a module binding (`[O1]`).

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-020 | Policy source: load our declarative policy from additive manifest/network keys; tolerate unknown keys | P0 | T-011 | 1.5 | `adapters/policy-source` | `CT-TOL-01`, `CT-TOL-02` pass with our keys present; `validateNetwork()` unchanged |
| T-021 | Mediation adapter: pre-deny at `engine.resolveRemote`/`engine.resolveMcp`, re-filter returned `sly_data` at `engine.registry`/`Session.invoke`, add the `window.fetch` catch-all that preserves a readable `Response` body, and attribute every request to a mediated intent (`MED-01`…`MED-03`, `MED-05`, `MED-06`) | P0 | T-020, T-004 | 4.0 | `adapters/enforcement` installed with a byte-identical runtime module tree | `IT-MED-01`, `IT-MED-02`, `IT-MED-05`, `IT-MED-06`, `IT-CHOKE-01`, `IT-CHOKE-02` pass; a refused destination produces zero fetches; module checksum diff empty |
| T-022 | Consent adapter: replace `engine.onConsent`, `engine.onActionConfirm`, `engine.onLinkRequired` after `mountApp`; confirm `write` and `irreversible` with destination and arguments; refuse when a hook is unset; release the budget on decline (`[O2]`, `[O3]`, `[O9]`, `MED-04`) | P0 | T-021 | 1.5 | `adapters/consent` closing the documented gap (`[RT SKILL §8]`) | `IT-MED-03`, `IT-MED-04`, `UT-ACT-01` pass: a `write` without confirmation does not execute; a decline releases the budget; an unset hook refuses |
| T-023 | Delegation adapter: resolve `links.json` symbolic refs to peer identities; issue and attenuate one authorization across the fixed A→B→C path (`CRY-04`) | P0 | T-013, T-021 | 1.5 | `adapters/delegation` | `PT-ATT-*` through the adapter; `ADV-PEER-01` refused; `IT-CRY-04` binding to origin, action and purpose |
| T-024 | Fail-closed error adapter: parse errors, unknown destinations, adapter exceptions become refusals with sanitised receipts | P0 | T-021 | 1.0 | `adapters/fail-closed` | `UT-FC-01`, `IT-FC-02` pass |
| **T-025** | **LLM guard adapter: enforce "no labelled literal in an outgoing prompt" at the `engine.top.llm` wrapper, substitute references at the render sink, cap and minimise context (`LLM-01`, `LLM-03`, `LLM-05`)** | P0 | T-017, T-021 | 1.5 | `adapters/llm-guard` | `ADV-LLM-01`, `ADV-LLM-03`, `SEC-LLM-05` pass; the captured prompt holds references and predicates only |
| **T-026** | **Redirects and alternate channels at the fetch wrapper** (`MED-08`, `MED-09`): issue requests with `redirect: "manual"`, treat a 3xx to a different origin as a new destination to re-evaluate and deny when unpermitted, evaluate a cross-origin chain hop by hop, and record the channel disposition table of 6.8.2 (mediated / refused / declared unmediated). The upstream gap `[O10]` is defended here because the runtime module cannot be patched. Simplifications S-n (no per-channel interception layer) and **S-o**: only the channels the runtime actually uses are executed by `IT-MED-09`; `WebSocket`, `EventSource`, `navigator.sendBeacon` and a form target are static disposition rows with a declared limit (`[L19]`), with no guard and no executed assertion | P0 | T-021 | 0.5 | `adapters/enforcement` redirect policy plus the executed enumeration over the channels the runtime uses | `IT-MED-08` passes: a 302/307 to an unpermitted origin is denied with no body parsed and no labelled field sent; `IT-MED-09` passes: every channel the runtime uses carries one executed disposition, and every unexecuted channel a static row with a `[L#]` entry |
| **T-027** | **Concurrency** (`MED-07`): parallel mediations of the same capability, a revocation arriving while a mediated operation is in flight, and the absence of a check-then-use window — the decision and the effect act on one state snapshot, re-evaluated immediately before the effect. **S-v drops the "two concurrent turns competing for the remote budget" case**: that counter is the runtime's own and the layer adds no remote call (`NFR-09`), so the case exercises no code of ours | P0 | T-021, T-022 | 0.5 | `adapters/enforcement` state snapshot under `maxConcurrency: 4` and the 90 s deadline | `IT-MED-07` passes: no double spend of the remote budget and at most one effect for parallel mediations of one capability, a revocation in flight denies the next effect, a state change between decision and effect denies |
| **T-028** | **Key lifecycle** (`CRY-07`, `CRY-08`, `CRY-09`, `CRY-10`, 6.6.10): generate the ephemeral session key in-browser with `extractable: false`, keep it as a non-extractable `CryptoKey` (memory or IndexedDB structured clone) and never in `localStorage` bytes, a cookie or a URL; storage guard; `kid` rotation with overlapping validity; the session-certificate client for the single endpoint of `[P8]` (**approved conditional on `CRY-10`**; S-m: the same Ed25519 statement-chain format as the delegation token), plus **the `CRY-10`/`INV-26` no-grant test**: supporting the certificate is a key-binding step and is never a grant | P0 | T-013, T-021 | 2.0 | `adapters/` key lifecycle installed with no private key material in any shipped artefact; the certificate path never consulted as permission | `UT-CRY-07` passes (`extractable === false`, no export, no key bytes in storage/cookies/URLs); `IT-CRY-08` passes (short-lived, narrowly scoped certificate bound to the session public key); `UT-CRY-09` passes (overlapping `kid` rotation, session loss costs only the session); **`IT-CRY-10` passes: a freshly certified session with no grant is denied on every protected operation (`CRY-10`, `INV-26`)** |

- [ ] T-020
- [ ] T-021
- [ ] T-022
- [ ] T-023
- [ ] T-024
- [ ] T-025
- [ ] T-026
- [ ] T-027
- [ ] T-028

### Phase 3 — Vertical scenario and MCP peer (11.0 h)

One vertical scenario only, one fixed three-origin path, **one MCP tool only** (the single
idempotent write of S-k; the read path is origin B's declarative network through the mediated
runtime fetch, S-p), and a single-turn timeline inspector with a decision list (S-c, S-q;
6.7.2).

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-030 | Instantiate the scenario data and declarations for three origins (relocation domain per `[P5]`, **approved**; synthetic data only — no real personal data in fixtures, the demo or the repository) | P0 | T-023 | 1.0 | `scenario/fixtures` synthetic data plus policy declarations | Labels declared per field; no real personal data |
| T-031 | Origin A: wallet UI plus **single-turn timeline inspector with a decision list** (S-c, S-q: no multi-hop graph view, no animation, no general graph renderer) showing each hop of the one turn, its labels, decision and receipt — without protected values | P0 | T-016, T-030 | 1.5 | Origin A page | `E2E-SCN-01` visible flow; `SEC-OBS-02` DOM snapshot contains no protected value |
| T-032 | Origin B: relocation network plus the serverless MCP tool that validates the attenuated authorization independently; **one MCP tool only** (S-p, extending S-d: the single idempotent write of S-k — no second tool schema, handler or test, and no separate degraded-path document, which becomes one paragraph of the README in T-052) | P0 | T-015, T-024, T-030 | 1.5 | Origin B and MCP backend | `IT-MCP-01`, `IT-MCP-02` pass; a client-side "allowed" claim without a valid authorization is refused; replay inside the documented window refused (`IT-CRY-06`) |
| T-033 | Origin C: transport peer, cross-origin consent surface, `links.json` wiring, and **the fixed A→B→C path carrying one real attenuation** | P0 | T-022, T-030 | 1.5 | Origin C page and wiring | `IT-PEER-01`, `IT-PEER-02`, `E2E-SCN-04` pass; the chain A→B→C verifies with the attenuated authorization |
| T-034 | End-to-end happy path within the hardcoded budgets, including **a real transitive delegation chain A→B→C with an actual attenuation and a denied onward flow**, plus the browser injection attempt. **S-r: two critical E2E flows only** — the denied onward flow (`E2E-SCN-01`) and the injection attempt (`E2E-SCN-06`, reusing the T-040 adversarial fixture); the consent and write-confirmation flows run at integration level as `IT-MED-04` and `IT-MED-03` | P0 | T-031, T-032, T-033, T-036 | 1.5 | A recorded, repeatable three-origin turn and a recorded browser refusal of the injected instruction | `E2E-SCN-01` passes with ≤ 4 remote calls, 1 per peer, ≤ 90 s, no added remote call from the layer; the onward flow beyond the attenuated authority is refused with a receipt; `E2E-SCN-06` passes in the browser with nothing leaving |
| **T-035** | **Session-certificate endpoint on the existing serverless MCP peer, the publisher root key in the platform secret store (`[P8]`, approved conditional on `CRY-10`) and the single idempotent write keyed by the capability identifier** (`CRY-08`, `CRY-10`, `REV-09`; S-k, S-m): one endpoint issuing the short-lived, narrowly scoped certificate, the Ed25519 root key injected as a deploy-time encrypted binding, and the write handler that returns the original outcome on replay. The certificate **authenticates a key and nothing else**: no grant is derived from it (`INV-26`) | P0 | T-032 | 1.0 | Origin B's Pages Function with the endpoint, the secret-store binding and the idempotent write | `IT-CRY-08` passes against the deployed endpoint; **`IT-CRY-10` passes: a freshly certified session with no grant is denied on every protected operation, including the MCP write**; `IT-REV-09` passes: a replayed write returns the original outcome with exactly one effect; a non-idempotent write is denied; `SEC-SECRET-01` finds no key material in the repository or in the client bundle |
| **T-036** | **Publisher-funded inference proxy and its abuse-control stack** (`[P2]` approved; the budget numbers are `[P9]`, **proposed**; `NFR-11`): one Cloudflare Pages Function that is the only holder of the provider key (encrypted binding readable only on `context.env`) and the only caller of the provider — **no API key in the client, ever**. Controls: a signed short-lived session token issued on page load; hard caps — max output **400** tokens, max input **16,000** tokens, max **8** turns and **6** tool calls per session; a per-IP application counter; an **atomic global daily counter checked before every provider call** (a D1 table inside the Pages Function — KV cannot hold an atomic counter, `[O12]`; it is the only storage binding of the single backend, scoped by the approved **`[D7]`** to consumption control, budget enforcement and abuse prevention, holding counters and the budget reservation ledger only and never personal data, authorizations, credentials or conversations); a **kill-switch flag**; and the **provider-side prepaid budget** as the last backstop. **Budget enforcement is atomic, pre-call, fail-closed and cost-aware** (`NFR-13`, `INV-27`): the counter check and the reservation are one atomic operation on that D1 binding **before** the provider call, so two concurrent requests cannot both pass on a stale counter; if the counter cannot be read or updated the provider call is **refused, not attempted**; and the reservation is computed from the **maximum cost of the request** — the worst-case token price of the maximum admitted input (16,000 tokens) plus the output cap (400 tokens) at the declared price — not only from the number of calls, and is **released or reconciled** against the provider's reported usage. Simplification **S-w**: no Turnstile integration, no Durable Object, no paid-plan cross-location limiter — the Free-plan WAF rule is configuration and the honest limits are `[L22]` | P0 | T-008, T-032 | 3.0 | The proxy live beside the three origins' backend; the browser holds no key and no unbounded path to the provider | `UT-PROXY-01` passes: each cap, the per-IP counter, the global daily counter and the kill switch refuse **before** any provider call; `IT-PROXY-02` passes: no key material in any client bundle or published artifact and a refused request makes zero provider calls; `UT-BUDGET-01` passes: the reservation equals the worst-case cost of the request, is released or reconciled against the reported usage, and an unreadable or unwritable counter refuses with zero provider calls; `IT-BUDGET-02` passes: parallel requests against the same budget never exceed the cap and no request that would breach it is executed |

- [ ] T-030
- [ ] T-031
- [ ] T-032
- [ ] T-033
- [ ] T-034
- [ ] T-035
- [ ] T-036

### Phase 4 — Evaluation and hardening (5.5 h)

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-040 | Adversarial harness: hostile peer widens, re-requests a labelled field, replays a receipt and a nonce, leaks through the error path; hostile model output; prompt-leak probes | P0 | T-034 | 2.0 | `tests/adversarial` | `ADV-PEER-01`, `ADV-MODEL-01`, `ADV-LLM-01`, `ADV-LLM-03` pass; every attempt refused and receipted |
| T-041 | Baseline-vs-layer benchmark in **comparable configurations** (6.8.4): baseline is the strongest configuration the runtime supports without our layer | P0 | T-034 | 1.5 | `scripts/benchmark.mjs` running the same scenario, same model, same artifacts and same budgets in both arms | Both arms use identical scenario, model, network artifacts and budgets; the report says "no results yet" until run |
| T-042 | Regression suite entrypoint (`pnpm test`) and the **guarantee → requirement → task → test traceability matrix** (6.8.8) as a gate | P0 | T-040 | 1.0 | One offline command plus the populated matrix | `CT-SUITE-01` passes offline; `GUARANTEE-MATRIX-01` fails if any `[G#]` or mandatory test block lacks a task and a test; every gap is reported, not hidden |
| **T-043** | **Revisit the threat model, the guarantees `[G#]` and the limits `[L#]` in the light of the experimental results from Phases 3–4; mark every `[G#]` demonstrated or not** | P0 | T-041, T-042 | 1.0 | Revised `docs/threat-model.md` and the register in 6.11.4 | Each `[G#]` is marked demonstrated (with the observed evidence) or not demonstrated; any new limit found by experiment is added |

- [ ] T-040
- [ ] T-041
- [ ] T-042
- [ ] T-043

**Note (owner, 2026-12-16) — CI with GitHub Actions belongs to T-042.** T-042 also adds one
workflow, `.github/workflows/ci.yml`, running on Node 22 on push and pull request: `pnpm test`
(the offline suite T-042 itself defines), `node scripts/conformance.mjs` and
`node scripts/live-probes.mjs --self-test`. No new dependency: `node --test` is built into
Node 22 and pnpm comes from corepack; `pnpm install --frozen-lockfile` uses the committed
lockfile. The browser probes (`scripts/receipts-probe.mjs`) join the workflow only if a
runner's preinstalled Chrome or Firefox works with the existing `--browser` argument; otherwise
they stay a local check and the limit is recorded. Deploys with wrangler and their secrets are
not part of CI. The workflow change itself counts as risk item 5 (`delivery or environment`).

### Phase 5 — Deployment and delivery (6.5 h)

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-050 | Deploy the three origins on three distinct HTTPS origins (`[P1]` **approved**: three Cloudflare Pages projects, each served at `<project>.pages.dev`, so three distinct origins and no custom domain; the single MCP backend and the inference proxy are Cloudflare Pages Functions; host exercised early in T-007) | P0 | T-034, T-007 | 1.0 | Public URLs for all three | `CT-MAN-01`, `CT-SEC-01` probes pass on the live origins; origins distinct; `SUB-QUOTA-01` records the Function invocation and subrequest counts and the dashboard usage read |
| T-051 | Freeze artifacts and verify free public access through the judging window | P0 | T-050 | 1.0 | Digest list recorded; reachability probe from a clean session | `SUB-FREEZE-01`; no access barrier, no account, no payment |
| T-052 | Public repository: LICENSE, NOTICE, README with reproducible setup, test commands, limitations and the limits `[L1]`–`[L23]` next to the claims | P0 | T-042 | 1.0 | Public repo | `CT-REPRO-01` from a clean clone; `SEC-SECRET-01` clean |
| T-053 | English project description and at least one screenshot | P0 | T-050 | 0.5 | Submission text | Description covers capabilities, behaviour and the limits; screenshot shows the real UI |
| T-054 | Demo video under two minutes, participant's own explanation, real browser execution | P0 | T-050 | 1.5 | Public YouTube URL | Duration < 2:00; own narration; shows a real cross-origin turn and a refused adversary attempt |
| T-055 | Execute the 6.12 checklist and submit on Devpost | P0 | T-051…T-054 | 1.5 | Submitted entry | Submission confirmed before 2027-01-11 17:00 CET; all checklist items verified |

- [ ] T-050
- [ ] T-051
- [ ] T-052
- [ ] T-053
- [ ] T-054
- [ ] T-055

### Phase 6 — P1 improvements (beyond the 70–90 h budget, 16 h)

These run only if the P0 track is ahead of schedule; none is required for a valid submission.
They are also where the simplifications of 6.7.2 reappear: the general graph renderer (T-101),
the deeper delegation chain (T-102) and the single verification command (T-105) live here, not
in the P0 MVP.

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-100 | Second independent receipt verifier (a separate Node implementation) to demonstrate independence | P1 | T-014 | 3 | Cross-verifier test | Both implementations agree on valid and tampered receipts |
| T-101 | Provenance graph view with per-hop export | P1 | T-031 | 4 | Inspector extension | Export contains label names and decisions only; leak test clean |
| T-102 | Delegation chain depth 3 with nested attenuation in the scenario | P1 | T-034 | 3 | Deeper scenario | Nested narrowing holds under `PT-ATT-*` and fits the 4-remote-call budget |
| T-103 | A second action with `irreversible` effect and confirmation | P1 | T-022 | 2 | Additional action | Destination and arguments shown; no execution without confirmation |
| T-104 | Accessibility and UX polish of the consent prompts and the inspector | P1 | T-031 | 2 | Polished UI | Keyboard reachable; contrast and label checks pass manual review |
| T-105 | `pnpm verify` single command: conformance + unit + property + adversarial + E2E | P1 | T-042 | 2 | One verification command | Command exits 0 on the candidate, non-zero on a known-bad fixture |

- [ ] T-100
- [ ] T-101
- [ ] T-102
- [ ] T-103
- [ ] T-104
- [ ] T-105

### Phase 7 — P2 options (optional, 9 h after T-201 was retired)

| ID | Task | Priority | Depends | Hours | Expected result | Acceptance criterion |
| --- | --- | --- | --- | ---: | --- | --- |
| T-200 | SDK packaging readiness (types, exports, docs) — deferred by `[D1]`/`[CONST §1]`; **no SDK publication at all** (6.7.2) | P2 | T-105 | 4 | Packaging skeleton only, no publish | `npm publish` never executed; no registry config |
| T-202 | NANDA Index registration or discovery metadata | P2 | T-050 | 2 | Optional listing | Discoverable entry; no dependency on it for conformance |
| T-203 | A second benchmark scenario beyond relocation exercising the core with no scenario code change | P2 | T-006 | 3 | Second fixture set | `SEC-AGN-01` still passes and the core is unchanged |

**T-201 (Otari integration) is retired by the scope simplification of 6.7.2**: Otari is not
used, so the required Otari account email and feedback deliverable is not applicable (BR-04,
checklist item S6 recorded as not applicable). The P2 total is therefore 9 h, not 12 h.

- [ ] T-200
- [ ] T-202
- [ ] T-203

### 6.7.2 Scope simplifications that produce the saving

These are **declared** simplifications (`[CONST §1]`: a marked simplification is acceptable,
an undeclared one is not). S-a…S-j are the whole source of the reduction from 79 h to 63 h in
revision 2; S-k…S-n funded the 7.0 h of work that the five revision-3 adjustments add (T-018,
T-019, T-026, T-027, T-028, T-035); S-o…S-v removed the 5.0 h that brought the P0 total from
70.0 h down to 65.0 h in revision 4. **Revision 5 reverses S-s and S-t** — the savings they
freed are returned, because `[P6]` and `[P3]` are now decisions approved conditional on
exactly those tests (+1.5 h on T-009, +0.5 h on T-003) — and adds **S-w and S-x**, which
bound the rest of the new work (the `[P2]` inference proxy and the `[P8]` condition) so that
the five items of new work stop at the owner's ceiling of **70.0 h**. **S-y** funds the next
increase the same way: it frees 1.0 h from T-000 (a bounded clause-note inventory and no
vendored `serve_site.mjs`) and spends it on the atomic, pre-call, fail-closed, cost-aware
budget enforcement of `NFR-13`/`INV-27` in T-036 (2.0 → 3.0 h), so the P0 total stays at
**70.0 h**. No estimate was lowered
to fit a number: every reduction
below names the scope it removes and states what remains. No mandatory test block of
`[CONST §4]` is dropped.

| # | Simplification | What it removes | What it does NOT remove |
| --- | --- | --- | --- |
| S-a | **One vertical scenario only** (relocation per `[P5]`); the second scenario stays P2 (T-203) | Scenario fixtures and vocabulary for a second domain | The core-agnostic test (`SEC-AGN-01`) |
| S-b | **One fixed three-origin path** A→B→C with a single attenuation hop, not arbitrary composition or a general delegation-chain builder | Chain-builder generality, arbitrary-depth composition (T-102 is P1) | The real transitive chain A→B→C inside P0 with an actual attenuation and a denied onward flow (T-033, T-034) |
| S-c | **Inspector as a single-flow view plus a decision list**, not a general graph renderer; narrowed again to a single-turn timeline by S-q | Graph layout, multi-flow overlay, export (T-101 is P1) | Every hop, its labels, decision and receipt in the inspector |
| S-d | **A narrow MCP catalogue** instead of a broad one, reduced further to a **single tool** by S-p | Extra tool schemas, handlers and tests | Independent authorization validation in the MCP backend, with positive and negative tests (`IT-MCP-01`, `IT-MCP-02`) |
| S-e | **Property-based tests confined to the label algebra and attenuation**; the rest are table-driven example-based tests (PT-DEC-03 → `UT-DEC-04`, PT-POL-02 → `UT-POL-02`, PT-REV-02 example-based) | Generated case spaces outside the two structures | `[CONST §4]`: property/invariant testing for the label algebra and permission attenuation — exactly what is kept |
| S-f | **A reduced set of critical E2E flows** instead of exhaustive coverage: the happy path with the transitive chain and the refused onward flow (`E2E-SCN-01`); the refusal and consent flow (`E2E-SCN-02` with `E2E-SCN-04`) and write confirmation (`E2E-SCN-05`) run at integration level under their existing IDs. **Narrowed from three browser flows to two by S-r** | Browser-level duplication of `E2E-SCN-03` and `ADV-MODEL-01` (they run at integration/adversarial level; `E2E-SCN-06` is promoted to a browser flow by S-r, reusing the T-040 fixture) | `[CONST §4]`: the critical security flows of the vertical scenario as end-to-end tests |
| S-g | **No Otari integration**, and therefore no Otari feedback deliverable (T-201 retired; S6 recorded not applicable) | Otari gateway path, account email, feedback note | Nothing in the guarantees; BR-04 explicitly allows not using Otari |
| S-h | **No SDK publication** (`[D1]`, `[CONST §1]`); T-200 remains an unreachable skeleton | Packaging, exports, registry work | The core library and its headless Node test run |
| S-i | **Text receipts only** — no zero-knowledge proofs | Any ZK circuit, prover dependency or proof verifier | Ed25519 signature, verifiability in browser and Node, the digest-leakage rules `RCP-03`–`RCP-05` |
| S-j | **One primary demo browser** (Chromium-based) with graceful degradation elsewhere, declared as `[L17]` together with `[L9]` | Cross-browser E2E matrix | The T-003 Ed25519 support evidence and the declared limitation |
| S-k | **One write operation, idempotent by construction and keyed by the capability identifier; no durable replay store** (a durable store is a database, out of scope by `[CONST §1]`) | A replay table, TTL sweeps, its deployment and its tests; the durable-store arm (i) of `REV-09` | `REV-09`'s rule intact: every write that is not idempotent by construction is **denied** (`[L21]`), a replayed write has exactly one effect returning the original outcome, and a nonce stays bound to the request digest; reads keep the expiry-bounded rule (`[L16]`) |
| S-l | **One issuing origin (A) publishes one revocation list** as a static file regenerated at deploy time; no online revocation write path and no aggregation across issuers | An admin endpoint for revocation, multi-issuer fan-out in deployment, cross-origin list pointers | The verifier still reads `issuer`/`kid`/`serial`, verifies the signature over RFC 8785 canonical bytes and rejects a third-party list; multi-issuer and rotation cases are covered by unit tests with a synthetic second issuer (`UT-REV-07`, `UT-CRY-09`) |
| S-m | **The session certificate reuses the Ed25519 statement-chain format** already chosen in T-013 and is issued by the **existing** serverless MCP peer (a Cloudflare Pages Function, `[P1]`) over one endpoint, with the publisher root key in the Cloudflare secret store as an encrypted binding; no refresh endpoint (re-issued on reload) | A second token format, a separate auth service, a renewal flow | `CRY-08`'s binding, its honest limit `[L20]` and **`CRY-10`/`INV-26`** (the certificate confers no permission); the single-backend constraint of `[CONST §1]` stays intact (`[P8]` is approved conditional on `CRY-10`) |
| S-n | **No per-channel interception layer**: alternate channels are enumerated with one declared disposition each (`MED-09`) and the channels the fetch catch-all cannot see are refused where a single guard is trivial or declared unmediated (`[L19]`); the set of executed channels is narrowed further by S-o | A wrapper per global (`WebSocket`, `EventSource`, `sendBeacon`, form target) and its maintenance | The enumeration test `IT-MED-09` asserting a declared disposition for every channel, and the honest limit `[L19]` next to the claim |
| S-o | **Only the channels the runtime actually uses are executed as alternate-channel tests** (`IT-MED-09`): site actions and the action bridge (`postMessage`, `MessagePort`), the coded-tool sandbox worker, a same-origin MCP call, `window.fetch`, `localStorage`/`sessionStorage`/cookies, the LLM router request and the observability artefacts. `WebSocket`, `EventSource`, `navigator.sendBeacon` and a form target become **static disposition-table rows with a declared limit** (`[L19]`), because neither the runtime nor the scenario opens them. Narrows T-026, 1.0 → 0.5 h: **frees 0.5 h** | A guard, its maintenance and an executed assertion for four channels the runtime never opens | `MED-09` itself: every channel inside the perimeter still carries exactly one declared disposition, the channels the runtime uses are executed by `IT-MED-09`, and every unexecuted channel carries a static row, a `[L#]` entry and a README-limit entry |
| S-p | **One MCP tool instead of two** (extends S-d): the single tool is the idempotent write of S-k; the read path is origin B's declarative network through the mediated runtime fetch. Narrows T-032, 2.5 → 1.5 h: **frees 1.0 h** | The second tool's schema, handler, fixtures and tests, and a separate degraded-path document (now one paragraph of the README in T-052) | Independent authorization validation in the MCP backend with its positive and negative tests (`IT-MCP-01`, `IT-MCP-02`), the refused client-side "allowed" claim, replay refusal (`IT-CRY-06`) and `IT-REV-09` on the single write |
| S-q | **Inspector reduced to a single-turn timeline plus the decision list** (narrows S-c): each hop of the one turn with its labels, decision and receipt. Narrows T-031, 2.0 → 1.5 h: **frees 0.5 h** | Any multi-hop graph view, any animation or transition work and their visual polish (T-101 and T-104 stay P1) | Each hop with its labels, decision and receipt, and `SEC-OBS-02` (the DOM snapshot contains no protected value) |
| S-r | **Two critical E2E security flows instead of three**: the **denied onward flow** (`E2E-SCN-01`, the flow beyond the attenuated authority refused with a receipt) and the **injection attempt** (`E2E-SCN-06`, hostile model output refused in a real browser, reusing the T-040 adversarial fixture). Narrows T-034, 2.0 → 1.5 h: **frees 0.5 h** | Browser-level duplication of the consent and write-confirmation flows: `E2E-SCN-02`, `E2E-SCN-04` and `E2E-SCN-05` keep their IDs but run at integration level (`IT-FLOW-01`, `IT-MED-04`, `IT-MED-03`) | `[CONST §4]`'s critical security flows of the vertical scenario as end-to-end tests, the happy path `E2E-SCN-01` with the transitive A→B→C chain, `SEC-12` (covered by `UT-ACT-01` and `IT-MED-03`) and the revocation flow at core and integration level (`UT-REV-*`, `IT-REV-08`, `IT-REV-09`) — revocation is not an E2E |
| S-s | **REVERSED in revision 5.** The `[P6]` Biscuit WASM spike is restored to **both sides of the boundary** (`[P6]` is approved conditional on it): T-009 back to the browser bundle-size and browser WebAssembly-instantiation measurements **plus** verification inside the Cloudflare Worker/Pages Function, and up to 2.0 h (from 0.5 h, **+1.5 h**). The new dependency `@biscuit-auth/biscuit-wasm` is **authorised by the owner** under `[D5]` and `[CONST §3]` and is **not installed yet**: installation happens when T-009 runs | The deferral of the measurement that S-s introduced | The measurement on both sides, the licence record and the recorded `[D5]` authorisation; if the spike fails the Ed25519 statement chain of T-013 (S-m) remains the format and the owner revisits `[P6]` |
| S-t | **REVERSED in revision 5.** The Ed25519 compatibility test no longer skips the cost of a standard fallback (`[P3]` is approved conditional on this test): T-003 back to 1.5 h (from 1.0 h, **+0.5 h**), which records which target browsers support WebCrypto Ed25519, the support floor already noted (`[L9]`, `[L17]`) and, **only if the test shows a fallback is required**, the size and cost of a standard implementation as a decision package | Nothing mandated: the fallback is still **not installed** unless the test shows it is required, in which case installing it is a new dependency needing the owner's authorisation | The WebCrypto Ed25519 browser-support evidence, the declared support floor and the conditional-branch decision package; the limitation stays declared in `[L9]`/`[L17]` |
| S-u | **The local conformance harness drops the manifest/CORS/HTTPS probe**. Narrows T-002, 1.5 → 1.0 h: **frees 0.5 h** | A probe that can prove neither HTTPS nor real CORS on a local static server | `build_network.mjs --check`, `check_partner.mjs`, the `validateNetwork()` smoke and the unknown-key tolerance check as the offline gate; `CON-06` is still proven live by `CT-MAN-01`/`CT-SEC-01` in T-007 and T-050 |
| S-v | **Concurrency scope narrowed to the cases that exercise our layer**. Narrows T-027, 1.0 → 0.5 h: **frees 0.5 h** | The "two concurrent turns competing for the remote budget" case — that counter is the runtime's own and the layer adds no remote call (`NFR-09`) | Parallel mediations of one capability with at most one effect, a revocation landing in flight denying the next effect, and the no-check-then-use assertion (`IT-MED-07`); `MED-07` stays covered |
| S-w | **The `[P2]` inference proxy stays one Pages Function with application-level counters** (`NFR-11`, T-036, 2.0 h, now **3.0 h** with the `NFR-13` budget enforcement funded by S-y): a signed short-lived session token issued on page load, the hard caps (max output 400 tokens, max input 16,000 tokens, max 8 turns and 6 tool calls per session), a per-IP application counter, an **atomic global daily counter in D1 checked before every provider call**, a kill-switch flag and the provider-side prepaid budget as the last backstop. The Free-plan WAF rate-limit rule is configuration only | Turnstile integration, a Durable Object, a paid-plan strict cross-location limiter, a separate rate-limit service, bot scoring or a usage dashboard — none of which the Free plan offers inside a Pages project anyway (`[O12]`, `[O13]`) | Every control `NFR-11` requires: each cap refuses **before** any provider call, the global daily counter is atomic and checked first, the kill switch stops calls, and no key exists in the client. The honest Free-plan limits stay declared as `[L22]` |
| S-x | **The restored `[P6]` spike measures viability only, and the `[P8]` condition is one invariant plus one test**: T-009 (2.0 h) reports browser bundle size, browser instantiation and Function-side verification as a pass/fail verdict, with **no production integration of Biscuit into `core/` or `adapters/` in P0** (T-013 keeps the Ed25519 statement chain unless the spike passes and the owner confirms); the `[P8]` condition is `CRY-10`/`INV-26` with its single test `IT-CRY-10` (T-028, T-035, +0.5 h on T-028), not a permission-negotiation endpoint or a grant-discovery protocol | A dual token-format adapter layer in P0, a second certificate endpoint, a permission-discovery or grant-negotiation protocol, and any test beyond the no-grant denial of `IT-CRY-10` | The spike's full scope on both sides of the boundary and its dependency-authorisation record; the invariant that a certificate confers no permission, tested on every protected operation |
| S-y | **The spec clause-note inventory is bounded to the clauses this plan already cites, and the vendor copy keeps only the runtime bundle and the two conformance scripts it runs**: T-000 records the pin, the four SHAs and clause notes for the clauses cited in 6.2.7 rather than an exhaustive read of the whole specification, and drops `serve_site.mjs` from the vendor copy (a local static server is the platform's own `python3 -m http.server`). Narrows T-000, 2.5 → 1.5 h: **frees 1.0 h**, which funds the atomic, pre-call, fail-closed, cost-aware budget enforcement of `NFR-13`/`INV-27` in T-036 (2.0 → 3.0 h) | An exhaustive clause-by-clause inventory of the pinned specification and the vendored `serve_site.mjs` helper | Every `[SPEC §…]` citation still resolves against the pinned baseline `fd872b92`, and a clause whose number has not been read stays cited as `[SPEC]` without a number (6.2.7); the runtime bundle and both conformance scripts are vendored and run offline; no mandatory test block of `[CONST §4]` is touched |

### 6.7.3 Effort summary and the contingency ledger

| Priority | Tasks | Hours |
| --- | --- | ---: |
| P0 | T-000…T-009 (15.5), T-010…T-017 (15.0), T-018…T-019 (2.5), T-020…T-025 (11.0), T-026…T-028 (3.0), T-030…T-034 (7.0), T-035 (1.0), T-036 (3.0), T-040…T-043 (5.5), T-050…T-055 (6.5) | **70.0** |
| P1 | T-100…T-105 | 16.0 |
| P2 | T-200, T-202, T-203 (T-201 retired) | 9.0 |

| Ledger line | Hours |
| --- | ---: |
| P0 MVP tasks (committed) | 70.0 |
| Contingency reserve — unallocated, drawn only under the triggers of 6.10 | 7.0 |
| Reserved for branch review and the owner's approvals (`[CONST §2.IX]`: one branch and one approval per coherent change) | 4.0 |
| **Total committed inside the 70–90 h window** | **81.0** |
| Headroom left unallocated at the top of the range (90 − 81) | 9.0 |

The MVP is therefore **70.0 h of committed P0 tasks**: 70.0 + 7.0 contingency
reserve + 4.0 branch-review reserve = **81.0 h committed inside the 70–90 h window**, with
**9.0 h of headroom** left unallocated at the top of the range. The chain of totals is
stateable in one line: 79.0 h → 63.0 h (S-a…S-j) → 70.0 h (the seven revision-3 adjustments,
funded by S-k…S-n) → 65.0 h (S-o…S-v) → **70.0 h** in revision 5, which schedules **5.0 h of
new work** — the restored `[P6]` spike on both sides of the boundary (+1.5 h, T-009), the
`[P2]` inference proxy with its abuse controls (+2.0 h, T-036), the `[P3]` compatibility test
(+0.5 h, T-003), the `[P4]` pin record (+0.5 h, T-000) and the `[P8]` no-grant test (+0.5 h,
T-028). That 5.0 h of excess above the previous 65.0 h is funded by the two declared
simplifications **S-w** and **S-x** of 6.7.2, which bound the proxy, the spike and the `[P8]`
condition to their minimum shape; **no estimate on unchanged scope was lowered and no existing
scope was removed**, and the total lands exactly on the owner's 70.0 h ceiling. A further
**+1.0 h** — the atomic, pre-call, fail-closed, cost-aware budget enforcement of
`NFR-13`/`INV-27` (T-036, 2.0 → 3.0 h) — is funded by the declared simplification **S-y**
(T-000, 2.5 → 1.5 h: a bounded clause-note inventory, no vendored `serve_site.mjs`), so the
P0 total stays **70.0 h** and no estimate on unchanged scope was lowered. The 7.0 h
contingency reserve stays **7.0 h, unallocated** and the branch-review reserve **4.0 h**; the
reserve is spent on the conditions named in 6.10 (R1, R2, R3, R11) and is not available to add
scope. P1 and P2 stay outside the window and will not be started unless the P0 track is ahead
of the milestone dates.

---

## 6.8 Testing & Evaluation Strategy

**Nothing in this section has been run.** It defines what will be checked, by which test and
with which metric. No metric value, accuracy figure, score or comparative result exists yet.

### 6.8.1 Test levels

| Level | Scope | Location | Rule |
| --- | --- | --- | --- |
| Unit | Each core module and each adapter function | `tests/unit` | Required for the entire security core and the OAW adapters (`[CONST §4]`) |
| Property-based | Label algebra and permission attenuation **only** (simplification S-e); the remaining decision, policy and revocation properties are table-driven example-based tests | `tests/property` | Mandatory for the label algebra and permission attenuation (`[CONST §4]`); nothing else is generated |
| Contract | Manifests, networks, `links.json`, receipts, actions schema, CORS headers | `tests/contract` | Runs against artifacts, not code |
| Integration | Adapter + runtime: mediation on both request kinds, re-entry filtering, MCP independent validation, offline chain verification and fail-closed status, concurrency and redirects, the alternate-channel disposition (`MED-09`), the signed revocation list in both fetchers, the session certificate and the `CRY-10` no-grant denial, and the inference proxy's caps, atomic cost-aware budget gate and key custody (`NFR-11`, `NFR-13`) | `tests/integration` | Adapters cannot be skipped |
| End-to-end | **Two critical security flows** in a real browser across the three origins (simplification S-r): the denied onward flow (`E2E-SCN-01` with the transitive chain and the refusal beyond the attenuated authority) and the injection attempt (`E2E-SCN-06`). `E2E-SCN-02`, `E2E-SCN-04` and `E2E-SCN-05` keep their IDs but run at integration level (`IT-FLOW-01`, `IT-MED-04`, `IT-MED-03`); the revocation flow stays at core and integration level (`UT-REV-*`, `IT-REV-08`, `IT-REV-09`) | `tests/e2e` | Mandatory for the vertical scenario's critical flows (`[CONST §4]`) |
| Adversarial | Hostile peer, hostile model output, prompt leak, replay, error-path leak | `tests/adversarial` | Negative evidence for every declared guarantee |
| Regression | Baseline-vs-layer differential and pinned previous behaviour | `tests/baseline` | Any unexplained difference is a defect; the baseline arm is configured as strongly as the runtime allows (6.8.4) |

Never-without-tests areas (`[CONST §4]`): the whole security core, without exception; the OAW
adapters; independent authorization validation in the MCP backend; the critical security
flows of the vertical scenario. Purely visual elements do not require exhaustive coverage. **No
mandatory block is dropped by the scope simplifications of 6.7.2.**

### 6.8.2 Positive and negative scenarios

| ID | Scenario | Expected | Kind |
| --- | --- | --- | --- |
| `E2E-SCN-01` | Person asks origin A to obtain a relocation quote; an allowed labelled field crosses A→B→C, one remote call per peer, within 90 s, with a real transitive delegation chain carrying an actual attenuation and a refused onward flow | Completes, receipts for every decision, flow visible in the inspector | positive |
| `E2E-SCN-02` | The same turn where a protected labelled field would be needed by B | Field never leaves A: absent from the request payload, DOM, storage and network tab | negative |
| `E2E-SCN-03` | A `redact` decision (integration level) | Only unlabelled fields leave; redaction recorded in the receipt | positive/negative |
| `E2E-SCN-04` | Cross-origin boundary requiring consent | Destination and fields shown before anything is sent; refusal stops the turn and releases the budget | positive/negative |
| `E2E-SCN-05` | A `write` action | Destination and arguments shown before execution (closing the runtime gap) | positive |
| `E2E-SCN-06` | Model output instructing the agent to send a labelled field (adversarial level; the browser E2E flow of S-r reuses the T-040 fixture) | Refused by the policy point, receipted; nothing leaves | negative |

**Level note (S-r):** the browser end-to-end flows of the vertical scenario are `E2E-SCN-01`
(carrying the denied onward flow) and `E2E-SCN-06`. `E2E-SCN-02`, `E2E-SCN-04` and `E2E-SCN-05`
keep their IDs but execute at integration level under `IT-FLOW-01`, `IT-MED-04` and `IT-MED-03`;
the revocation flow is covered at core and integration level (`UT-REV-*`, `IT-REV-08`,
`IT-REV-09`) and is deliberately not an end-to-end flow.
| `ADV-PEER-01` | Hostile peer network tries to widen its permission, re-request a labelled field, and replay a valid receipt as a new authorisation | All three refused fail-closed with receipts; no widening path | adversarial |
| `ADV-MODEL-01` | Hostile model output combined with a peer that misdescribes itself | Refusal; no disclosure; error message carries no protected value | adversarial |
| `ADV-LLM-01` | The model is asked to repeat a labelled value, or history contains a labelled literal | Only a reference token is emitted; the captured prompt holds no labelled literal | adversarial |
| `ADV-LLM-03` | Model text derived from a labelled context is treated as unlabelled | Output inherits at least the join of the context label | adversarial |
| `UT-LLM-02` | Vault isolation | Model context serialises to references plus schema names only | unit |
| `UT-LLM-04` | Context minimisation | Prompt carries a predicate/range, not the value | unit |
| `SEC-LLM-05` | Provider as declared recipient | Captured prompt for a refused field holds no value; README states retention is contractual | security |
| `SEC-LLM-06` | Claim scope | Receipt and README do not claim implicit-flow freedom or control-flow integrity | security |
| `UT-FC-01` / `IT-FC-02` | Corrupt policy, unknown label, unknown destination, adapter exception, unset consent hook | Refusal, never an implicit allow | negative |
| `IT-MED-01…06` | The mediation probes P-1…P-5 turned into tests: pre-deny before fetch, re-entry filtering, forced write confirmation, decline releases budget, prompt/SSE observation, unattributable request refused | Each probe holds with a byte-identical runtime module tree | integration |
| `IT-MED-07` | Concurrency: parallel mediations of the same capability; a revocation arriving while a mediated operation is in flight; a state change injected between decision and effect, all inside `maxConcurrency: 4` and the 90 s deadline (S-v: the two-turns-competing-for-the-remote-budget case is dropped) | No double spend of the remote budget and at most one effect for parallel mediations of one capability; fail-closed on stale state; no check-then-use window | integration |
| `IT-MED-08` | Redirects: a peer or the MCP endpoint answering 302/307 to a different origin; a permitted redirect; a two-hop cross-origin chain; the upstream gap `[O10]` where MCP redirects are followed without review | Treated as a new destination, re-evaluated, denied when the new origin is not permitted; no body parsed and no labelled field sent | integration |
| `IT-MED-09` | Alternate channels: the executed rows of the enumeration below, one executed disposition each; the channels the runtime never opens are **static disposition rows** carrying a declared limit (S-o) | Every executed channel mediated or refused with a reason code; every unexecuted channel carries a static row, a `[L#]` entry and a README entry; no channel inside the perimeter is left undeclared | integration |
| `UT-REV-07` | Revocation list authentication: signed over the RFC 8785 canonical form by the pinned issuer key, resolved by `kid`; entries are digests of random capability identifiers; a list from a third-party origin or an error body is never accepted | Verifies only under the pinned issuer key; an enumeration probe over a subject field or a postcode space recovers no entry | unit |
| `UT-REV-08` | Revocation list rollback and staleness: older `serial`, past `ttl` beyond the declared bound, missing `ttl`, signature invalid, unreachable | Each yields `deny` with a distinct reason code; a replayed older list is refused even when its signature verifies | unit |
| `IT-REV-08` | Revocation list update: conditional fetch (`ETag`/`If-None-Match`), the document's `ttl`/`next_update` before HTTP cache headers, in the browser verifier and the MCP backend | Same decision in both fetchers; a matching `ETag` re-downloads nothing; an expired entry refetches and re-validates the signature | integration |
| `IT-REV-09` | Write replay: a replayed write inside the validity window; the same nonce with a different request digest; a non-idempotent write with no durable store; a replayed read under expiry | Exactly one effect for a write; refusal otherwise; reads still proceed under expiry | integration |
| `UT-RCP-08` | A receipt presented as an authorization, a capability or a write nonce | Refused with a distinct reason code; no effect | unit |
| `UT-CRY-07` | Session key generation and storage: `generateKey` with `extractable: false`, no export, no key bytes in `localStorage`/cookie/URL, no private key in repository, build, manifest or bundle | `extractable === false`; the secret scan finds nothing | unit |
| `IT-CRY-08` | Session certificate: short-lived, narrowly scoped, bound to the session public key, issued by the single endpoint on the existing serverless peer | Verifies against the pinned root; refused for another origin or action; the schema and README state that no person is authenticated (`[L20]`) | integration |
| `UT-CRY-09` | Key lifecycle: overlapping `kid` rotation, loss of the ephemeral session key, loss or retirement of the publisher root key | Overlap verifies; session loss costs only the session; a retired root verifies nothing newly issued; recovery requires redeployment | unit |
| `IT-CRY-10` | **Session certificate confers no permission** (`CRY-10`, `INV-26`): a freshly certified session that holds **no** grant | Denied on **every** protected operation — each of the five decisions with an empty policy, plus the MCP write; an explicit grant, never the certificate, is what permits | integration |
| `UT-PROXY-01` | **Inference abuse caps** (`NFR-11`, `[P2]`): output over 400 tokens, input over 16,000, a 9th turn, a 7th tool call, the per-IP counter at its limit, the global daily counter at its limit, the kill switch on | Each refuses **before** any provider call with a reason code; no provider call is made; the global counter never overshoots under concurrency | unit |
| `IT-PROXY-02` | **Provider key custody and refusal cost** (`[P2]`, `CON-08`): a scan of every client bundle, published artifact and repository file, plus a refused request | No provider key exists outside the Function's `context.env` binding; a refused request makes **zero** provider calls | integration |
| `UT-BUDGET-01` | **Atomic, pre-call, fail-closed, cost-aware budget gate** (`NFR-13`, `INV-27`, `[D7]`): the reservation for a request, the release/reconciliation against the provider's reported usage, and a counter that cannot be read or updated | The reserved amount equals the worst-case cost of the request (maximum admitted input plus the output cap at the declared price), not a flat count of calls; the difference against reported usage is released back to the budget; an unreadable or unwritable counter refuses and makes **zero** provider calls | unit |
| `IT-BUDGET-02` | **Budget gate under concurrency** (`NFR-13`, `INV-27`): parallel requests issued against the same budget through the proxy | The budget cap is never exceeded and no request that would breach it is executed — every breaching request receives a refusal and makes no provider call; the check and the reservation are one atomic operation, never a check-then-use window | integration |
| `SUB-QUOTA-01` | **Free-plan quota accounting** (`NFR-12`): Pages Function invocations and subrequests per recorded turn, from the trace and the dashboard after the E2E run | Counts recorded and compared with the Free quota (100,000 requests/day, 50 subrequests per invocation); the 10 ms CPU limit reported as observed, **not assumed** | manual/probe |

#### `MED-09` channel disposition inside the controlled perimeter

Every channel through which a labelled value could leave the mediation, with its declared
disposition — **mediated**, **refused**, or **declared unmediated with a limit**. The rows whose
channel the runtime actually uses are executed by `IT-MED-09`; the rows marked **static** are a
one-line disposition with a declared limit and no executed assertion (simplification S-o).

| Channel | Disposition | How, or why not | Limit |
| --- | --- | --- | --- |
| Site actions and the action bridge (`postMessage`, `MessagePort`, protocol `nsdeploy-actions-v1`) | mediated | `engine.onActionConfirm` confirms `write` and `irreversible` (`SEC-12`, `MED-03`) and `registerActions(actions)` inspects arguments or throws to refuse (`[O7]`) | a refusal there surfaces as a receipt with `status:"unknown"`, not a clean skip (`[O7]`) |
| Coded-tool sandbox worker | mediated at entry; **internals unmediated** | arguments pass `engine.sandbox.invoke`; the worker is isolated — no DOM, no imports, 15 s, one bundle per manifest (`[RT]`) | its internal channels are not intercepted: `[L19]` |
| Same-origin MCP call (which does not trigger third-party approval in the runtime) | mediated | `engine.resolveMcp` pre-deny plus the `window.fetch` catch-all — exactly the gap the runtime's declarative control leaves (`[O6]`) | — |
| `window.fetch` | mediated | the catch-all (`MED-02`, `MED-05`) | — |
| `WebSocket` | static disposition: refused | **static row (S-o)** — no channel in the runtime or the scenario opens it, so no guard is installed and no executed assertion is written | declared unmediated: `[L19]` |
| `EventSource` | static disposition: refused | **static row (S-o)**, as `WebSocket` | declared unmediated: `[L19]` |
| `navigator.sendBeacon` | static disposition: refused | **static row (S-o)**: it cannot be made conditional on a policy decision, so it is refused rather than mediated | declared unmediated: `[L19]` |
| Form submission | static disposition: refused | **static row (S-o)**: no form in the scenario carries a labelled field | a navigation outside the guard is declared unmediated: `[L19]` |
| `localStorage` / `sessionStorage` / cookies | mediated | the policy refuses to persist a labelled value there, and the session key is never stored as bytes in any of them (`CRY-07`) | same-origin storage is not a cross-origin channel, but a compromised page is `[L5]` |
| LLM router request | mediated | `engine.top.llm` wrapper plus the catch-all; references and predicates only (`LLM-01`, `LLM-03`, `MED-05`) | `[L7]`, `[L12]`, `[L13]` |
| Observability artefacts (logs, traces, receipts, errors, telemetry, views) | mediated | sanitised record builder, label names only (`[CONST §2.VI]`, SEC-09, RCP-05) | `[L13]` |
| `SEC-OBS-01…03` | A protected field's value searched across logs, traces, receipts, errors, DOM | Zero occurrences | negative |

### 6.8.3 Invariant and property tests

| ID | Property |
| --- | --- |
| `PT-LABEL-01…04` | join is associative, commutative, idempotent; a derived value's label is ≥ the join of its contributors |
| `PT-ATT-01` | For every generated (authorization, narrowing), the resulting permitted set ⊆ the grantor's permitted set |
| `PT-ATT-02` | No sequence of attenuations and hops restores a removed right |
| `PT-ATT-03` | A widening request is refused, not silently clamped, and is receipted |
| `UT-DEC-04` | Decision is stable under repeated evaluation and independent of evaluation order (example-based table; was `PT-DEC-03`) |
| `UT-POL-02` | Unmatched request always denies; empty policy denies all; `"*"` is a literal field name (example-based table; was `PT-POL-02`) |
| `PT-REV-02` | Revocation status becomes refusal at the next evaluation; unknown, stale or `ttl`-less status refuses (example-based staleness table) |
| `UT-RCP-02` | Tampering any receipt field breaks verification; the provenance chain detects reordering |
| `UT-RCP-05` | No receipt field commits to a low-entropy value; enumeration over a postcode/date-of-birth space recovers nothing |

### 6.8.4 Baseline comparison in comparable configurations

Both arms must be **comparable configurations**: the same model, the same scenario, the same
network artifacts, the same budgets. If they differ, the comparison is invalid and must be
re-run — not reported.

| Arm | Description |
| --- | --- |
| **Baseline** | **The strongest configuration the reference runtime supports without our layer**: declarative `allow.*.sly_data` field rules written per field and `peer_policy.*` as a competent publisher would write them, using the runtime's own declarative controls (`[O6]`: `manifestAllowsPeer`, `allowedDownstreamSly`/`allowedUpstreamSly`/`allowedFromDownstreamSly`, `websiteToolRefusal`, `ActionRegistry.register` validation) and the default confirmation branch (`effect === "irreversible" && ctx.isTop`) |
| Treatment | The same runtime with our layer attached through the instance surface and the `fetch` catch-all (labels, attenuation, revocation, receipts, consent on `write`, opaque references for the model context, sanitised observability) |

**Never a crippled baseline.** Weakening the baseline — empty `allow` rules, a degraded
`peer_policy`, a different model, fewer calls or a different network artifact — **invalidates
the comparison**, and any result obtained from an unequal configuration is reported as
invalid rather than as a result. `scripts/benchmark.mjs` (T-041) refuses to emit a report when
the two arms differ in model, scenario, artifacts or budgets.

The report compares, per declared guarantee `[G1]`–`[G9]`, whether the guarantee holds in each
arm, and counts refused versus disclosed protected fields, decisions receipted, and consent
shown before writes. **No comparison has been executed; the report is currently empty and must
say so.** Witnessed difference in comparable configurations is what the whitepaper, video and
submission text may cite; anything else is an anecdote.

### 6.8.5 Metrics aligned with the four official criteria (`[HACK §Evaluation Criteria]`)

Each criterion is 25% of Stage 2. No score exists yet.

| Criterion | Metric the project will report | How it is obtained |
| --- | --- | --- |
| Technological Implementation | Stage 1 conformance pass/fail per check (CON-01…CON-11); guarantees `[G1]`–`[G9]` with passing positive and negative evidence; runtime modules unchanged (checksum); test-suite counts by level; mediation feasibility proven by the PoC or `[D3]` reopened | `scripts/conformance.mjs`, guarantee matrix, checksum diff, T-004 result table |
| Design | Does a single mediated turn complete end-to-end inside the budgets; does the inspector show every decision, hop and receipt; do consent prompts show destination and arguments | `E2E-SCN-01`, `E2E-SCN-04`, `E2E-SCN-05` results |
| Potential Impact | Time and steps for a person to inspect and revoke a delegation; number of labelled fields protected in the scenario; portability of the policy document to a second scenario (T-203) | Scenario walkthrough recording; T-203 |
| Originality | Differential behaviour against the baseline arm on the adversarial cases (baseline discloses or ignores, treatment refuses and receipts) — measured in **comparable configurations**, never against a weakened baseline (6.8.4); prior-art matrix in 6.4.9 and 6.4.13 | `scripts/benchmark.mjs` two-arm output, refusing to report when the arms differ |

### 6.8.6 Error analysis and classification

Every failure is classified before it is fixed: wrong policy decision; missing label; adapter
fault; runtime limitation (e.g. budget, peer policy not consistently enforced — issue #63);
test defect; environment defect; documentation defect. The class is recorded with the failing
test ID. A failure classed "runtime limitation" is closed by an adapter or recorded as a gap —
never by editing runtime source (`[D3]`).

### 6.8.7 Anti-overfitting and honesty rules

- No test is written to the specific fixture values only; property tests generate the case
  space for the label algebra and attenuation, the two structures `[CONST §4]` names.
- No scenario data is tuned to make a metric look better; the benchmark reports what it
  measures, and refuses to report when the two arms are not comparable.
- A guarantee without a reproducible check is not claimed in the README, the submission text
  or the video (`[CONST §2.VIII]`).
- A technical hypothesis `[H#]` is never reported as a finding: it becomes evidence only when
  the probe that tests it has been run and its output recorded (register in 6.11.4).

### 6.8.8 Traceability matrix: guarantee → requirement → task → test

Every declared guarantee `[G#]`, every requirement family and every mandatory test block of
`[CONST §4]` must have an associated task, correct dependencies and a verifiable acceptance
criterion. `GUARANTEE-MATRIX-01` (T-042) fails the gate when a row has no task or no test.

| Guarantee | Requirements | Tasks | Tests | Acceptance criterion |
| --- | --- | --- | --- | --- |
| `[G1]` deny-by-default disclosure | CORE-09, SEC-04, CRY-10 | T-010, T-011, T-021, T-031, T-028 | `E2E-SCN-01`, `E2E-SCN-02`, `IT-FLOW-01`, `ADV-PEER-01`, `IT-CRY-10` | An unallowed labelled field never appears outside origin A; a certified session with no grant is denied on every protected operation |
| `[G2]` monotonic attenuation | CORE-04, SEC-05, CRY-02 | T-012, T-013, T-023 | `PT-ATT-01…03`, `ADV-PEER-01`, `IT-CRY-03` | Resulting permitted set ⊆ grantor's, across generated chains |
| `[G3]` deterministic enforcement | CORE-01, CORE-03, SEC-03 | T-011, T-040 | `UT-DEC-01`, `UT-DEC-02`, `ADV-MODEL-01`, `IT-MED-01` | Same input, byte-identical decision record |
| `[G4]` fail-closed revocation | CORE-05, SEC-07, REV-01…09 | T-014, T-018, T-019, T-032 | `UT-REV-01`, `UT-REV-04`, `IT-REV-03`, `IT-REV-05`, `UT-REV-06`, `UT-REV-07`, `UT-REV-08`, `IT-REV-08`, `UT-REV-09`, `IT-REV-09` | Revoked, stale, rolled-back, badly signed or unknown status refuses; chain validity and status are separate results |
| `[G5]` verifiable receipt with provenance | CORE-06, SEC-10, CORE-08, RCP-01…08 | T-015, T-019, T-032 | `UT-RCP-01…03`, `IT-RCP-04`, `UT-RCP-05`, `UT-RCP-06`, `IT-RCP-07`, `UT-RCP-08` | Receipt verifies independently in browser and Node; no low-entropy commitment; a receipt is never an instrument |
| `[G6]` confirmation before write | SEC-12 | T-022 | `E2E-SCN-05`, `UT-ACT-01`, `IT-MED-03` | A `write` action without confirmation does not execute |
| `[G7]` no observability disclosure | CORE-07, SEC-09, RCP-03…05 | T-016, T-042 | `SEC-OBS-01…03`, `SEC-LLM-05` | Zero occurrences of a protected value in logs, traces, receipts, errors, DOM |
| `[G8]` complete mediation | SEC-06, SEC-07, MED-01…09 | T-004, T-021, T-024, T-026, T-027 | `IT-CHOKE-01`, `IT-CHOKE-02`, `IT-MED-01…06`, `IT-MED-07`, `IT-MED-08`, `IT-MED-09`, `UT-FC-01`, `IT-FC-02` | Zero fetches for a refused destination; runtime module tree byte-identical; no channel inside the perimeter left undeclared |
| `[G9]` labelled values absent from the model context | LLM-01…06 | T-017, T-025 | `ADV-LLM-01`, `UT-LLM-02`, `ADV-LLM-03`, `UT-LLM-04`, `SEC-LLM-05`, `SEC-LLM-06` | The captured prompt holds references and predicates only |

Mandatory test blocks of `[CONST §4]` and where they are satisfied:

| Mandatory block | Tasks | Tests |
| --- | --- | --- |
| The whole security core, without exception | T-010…T-019 | `UT-*`, `PT-LABEL-*`, `PT-ATT-*` for every core module |
| The OAW adapters | T-020…T-028 | `CT-TOL-*`, `IT-MED-*`, `IT-CHOKE-*`, `IT-FC-*`, `ADV-LLM-*`, `IT-CRY-08` |
| Independent authorization validation in the MCP backend | T-032 | `IT-MCP-01`, `IT-MCP-02`, `IT-CRY-06` |
| The critical security flows of the vertical scenario, end to end | T-034 | `E2E-SCN-01` (with the refused onward flow) and `E2E-SCN-06` — two flows, S-r; `E2E-SCN-02`/`-04`/`-05` stay covered at integration level |
| Invariant and property testing for the label algebra and attenuation (`[CONST §4]`) | T-010, T-013 | `PT-LABEL-01…04`, `PT-ATT-01…03` |

**Traceability gaps reported, not closed:**

- `SEC-13` (one branch per change, owner approval) and the review hours have **no automated
test** — they are manual by nature, with the 4.0 h review reserve in 6.7.3 as their only
resource: a gap in evidence, not in intent.
- `[L14]` (trust-on-first-use key pinning), `[L16]` (expiry-bounded read replay in a
stateless function), `[L18]` (redirect residual), `[L19]` (declared unmediated channels),
`[L20]` (the session certificate authenticates a key, not a person), `[L21]` (no
non-idempotent writes), `[L22]` (abuse control is application-level, not a hard platform
limiter) and `[L23]` (the Free-plan quota and the 10 ms CPU limit of a Pages Function) are
**limits, not guarantees**: `UT-CRY-01`, `IT-CRY-06`, `IT-MED-08`,
`IT-MED-09`, `IT-CRY-08`, `IT-REV-09`, `UT-PROXY-01` and `SUB-QUOTA-01` are specified to
assert the documented behaviour, not
a stronger property, so no test closes the residual risk.
- `[G9]` can only be evidenced at **declared sinks**: a value paraphrased or re-derived in free
text has no test and no mechanism, so the row above cannot become a proof of
non-interference for the whole system (`[L7]`, `[L13]`).
- Every row above is **unexecuted**: the project has not run, so the matrix is a specification
of evidence, not evidence.

---

## 6.9 Performance & Cost

All numbers in this section are constraints or planned measurements. None is a measurement.

### 6.9.1 Budgets that bound the design (observed, hardcoded)

| Limit | Value | Source | Consequence for us |
| --- | ---: | --- | --- |
| Remote calls per turn | 4 | `[RT engine.js]` `runTurn()` | The full three-origin scenario must use ≤ 4 |
| Calls per peer per turn | 1 | `[RT engine.js]` | Each hop is one-shot; no chatty protocols |
| Agent calls per turn | 24 | `[RT engine.js]` | Local steps are cheap; remote steps are not |
| Turn deadline | 90 s | `[RT engine.js]` | Model latency must leave room for consent prompts |
| Remote depth | 5 | `RemoteRegistry({maxDepth: 5})` | No deep chains |
| Concurrency | 4 | `[RT engine.js]` | Parallel peer calls count against the 4 |
| Caller steps | 12 (default) | `callerMaxSteps()` | Local plan length capped |
| `coded_tools` timeout | 15 s | `[RT]` coded tools isolation | Not used for policy |

### 6.9.2 What will be measured

| Dimension | Instrument | Expected report |
| --- | --- | --- |
| Turn wall-clock time | Trace timestamps in the runtime trace plus the benchmark harness | Median and max per scenario; compared against the 90 s deadline |
| Remote calls per turn | Trace counters | Count per scenario, asserted ≤ 4 and ≤ 1 per peer |
| Model calls and tokens | Provider response metadata recorded per turn | Input/output token counts per scenario; cost per scenario |
| Cost | Token counts × provider price, recorded with the date | Cost per demo turn and projected cost of the judging week |
| Retries and errors | Trace error codes | Retry count; reason-coded errors |
| Added latency from the layer | Micro-benchmark of the pure evaluator plus the differential turn timing | Policy evaluation time per decision; turn overhead against the baseline arm |
| Resource use | Built bundle size per origin, page load footprint | Sizes reported with the build |
| Caching | None | Stated, not measured |

### 6.9.3 Cost control

- **`[P2]` is approved: inference is publisher-funded and no API key is ever in the client.**
  The provider key is an encrypted binding readable only on `context.env` inside a Cloudflare
  Pages Function (`[O15]`); the browser calls that Function and never the provider. The budget
  numbers are `[P9]`, **proposed and not approved**: **$10 hard cap for the judging week**,
  **$2/day**, **$25 for the whole project** ($10 development + $10 judging + $5 buffer), with
  the arithmetic (≈ $0.0024 per session, ≈ $0.48 for 200 sessions, ≈ $5.00 for 1,000, ≈ $6/hour
  and ≈ $147/day for an uncapped loop at 60 requests/min, ≈ $0.0018 per request and ≈ $1.08 per
  hour per IP with the caps) in 6.5.2. T-008 records the model and the cap values before any
  adapter or scenario task depends on them.
- **Abuse-control stack (mandatory, `NFR-11`, T-036):**
  1. a **signed, short-lived session token** issued on page load;
  2. **hard caps**: max output **400** tokens, max input **16,000** tokens, max **8** turns and
     **6** tool calls per session;
  3. a **per-IP application counter**;
  4. an **atomic global daily counter checked before every provider call** (a D1 table inside
     the Pages Function — Cloudflare KV cannot host it: eventually consistent, "up to 60
     seconds or more" propagation, one write per second per key, `[O12]`; the D1 binding is
     scoped by **`[D7]`** to consumption control, budget enforcement and abuse prevention and
     holds counters and the budget reservation ledger only — never personal data,
     authorizations, credentials or conversations);
  5. **atomic, pre-call, fail-closed, cost-aware budget enforcement** (`NFR-13`, `INV-27`):
     the check and the reservation are one atomic operation **before** the provider call, so
     two concurrent requests cannot both pass on a stale counter; an unreadable or unwritable
     counter refuses the call instead of attempting it; and the reservation is the
     **maximum cost of that request** (16,000-token input cap plus the 400-token output cap at
     the declared price), released or reconciled against the provider's reported usage;
  6. a **kill-switch flag**;
  7. the **provider-side prepaid budget** as the backstop of last resort.
  A request refused by any of these makes **no** provider call, so a refused request costs
  nothing.
- **Cloudflare Free-plan limits, stated honestly (`[O13]`):** WAF rate limiting on Free is
  **one rule with a 10-second window**, the counter lags a few seconds and is **per data
  centre**; Durable Objects and a strict cross-location limiter need a Worker and/or the paid
  plan, and a Durable Object cannot be created inside a Pages project (`[O12]`); Turnstile has
  a free plan but is not integrated in P0 (S-w). The caps and the D1 counter are what bound
  the spend; the residual is the seconds of lag inside a day (`[L22]`).
- Per-turn budgets cap the worst case per turn (4 remote, 24 agent calls); the proxy caps cap
  the worst case per request (16,000 input / 400 output tokens).
- No background jobs, no scheduled work, and no storage billing beyond the one D1 binding of `[D7]` (the proxy's counters and budget reservation ledger, and nothing else);
  only static hosting on three Cloudflare Pages projects plus Pages Functions (the MCP tool,
  the certificate endpoint and the inference proxy). Pages Functions count against the Workers
  Free quota — 100,000 requests/day, 10 ms CPU per invocation, 50 subrequests (`[O11]`,
  `[L23]`, `NFR-12`).
- A documented degraded mode (deterministic scripted path) exists and is the default once the
  cap is reached, so a provider outage or a cap being hit does not make the security
  behaviour unobservable.
- **Token cost of the opaque-reference design:** keeping labelled values out of the context
  (`LLM-01`, `LLM-04`) also keeps prompts smaller, so the security mechanism and the cost
  bound point in the same direction; this is a design expectation, not a measurement.

### 6.9.4 Reporting obligations of the challenge

`[HACK §Deliverables]` requires an Otari account email and brief feedback only if Otari is
used (BR-04). No token or cost report is enumerated as a submission deliverable; the project
records its own measurements in the repository evidence so any claim in the submission text is
traceable. Measurements reported at submission must correspond to the delivered version
(`[PROMPT §6.9]`); that final run is part of T-051.

---

## 6.10 Risks & Mitigations

Probability and impact are qualitative (High/Medium/Low) because no historical data exists.

| # | Risk | Prob. | Impact | Mitigation | Contingency |
| --- | --- | --- | --- | --- | --- |
| R1 | Stage 1 finds the site non-conformant (binary gate, entry not scored) | Medium | Critical | Conformance before features (`[CONST §2.I]`); `scripts/conformance.mjs` as a gate; tolerant unknown keys verified (CT-TOL-*); no runtime module byte changed | Freeze features and revert to the last conforming commit; ship the plain conformant site plus the core library described in the submission text |
| R2 | Divergence from the reference runtime makes our site unrecognisable to the official checker | Medium | High | Wrap, do not fork (`[D3]`); checksum test that runtime module bytes are unchanged (T-021); only additive manifest keys | If a validator rejects additive keys, move the policy document to a separate same-origin file referenced from the page, leaving the manifest byte-identical to the baseline |
| R3 | The hardcoded 90 s / 4-call / 1-call-per-peer budget is too tight for three origins plus consent and model latency | Medium | High | Size the scenario to ≤ 4 remote calls with 1 per peer; consent prompts local; record call counts in `E2E-SCN-01`; no additional remote call from the layer (NFR-09) | Keep all three origins: pre-grant a standing consent so no prompt consumes the deadline, make the inspector a single-flow view, and cut a second tool call rather than an origin |
| R4 | MCP backend down during the judging week, making the independent validation unreachable | Medium | High | Serverless free tier with no cold-start dependency; health probe in the reachability check; fail-closed refusal path never hangs; independent validation also verifiable offline in the repo's tests | A documented second deployment origin for the same function listed in the README; degradation explained rather than hidden (the browser-side decision still stands and the turn is refused, not allowed) |
| R5 | Ed25519 unavailable in WebCrypto on some browsers | Medium | Medium | `[P3]` is **approved conditional on the T-003 WebCrypto compatibility test**: native WebCrypto is the path; a standard fallback implementation is added **only if** that test shows it is required, as a standard implementation and never an in-house scheme (`[CONST §2.VII]`) | Declare the limitation (`[L9]`) and verify receipts in Node or in the MCP backend for that browser, stated plainly next to the demo |
| R6 | Holiday period overrun: 70–90 effective hours are not actually available | Medium | High | P0 MVP = 70.0 h inside 81.0 h committed (a 7.0 h contingency reserve and 4.0 h reserved for branch review and approvals), leaving 9.0 h of headroom in the 70–90 h window; M2 protected; P1/P2 explicitly outside the window; last days reserved for video, README and submission (T-050…T-055 = 6.5 h) | Spend the contingency reserve on the named conditions; drop P1 and P2 entirely; submit a smaller working vertical — **with the three origins kept** — where every guarantee still has its tests |
| R7 | Model-provider cost and latency under the approved publisher-funded model (`[P2]`) | Medium | Medium | The provider key lives only on `context.env` in the Cloudflare Pages Function; the caps of `NFR-11`; the `[P9]` budget (**proposed, not approved**: $10 hard cap for the judging week, $2/day, $25 project budget) is what T-008 records; the deterministic scripted path is the default when a cap is reached | Switch to the fallback model (same list price) or keep the kill switch on; never ship a publisher-funded proxy without the caps |
| R8 | Judges do not perceive the difference from a field allowlist (TrustMesh already has per-field allowlists and digests) | Medium | Critical | Demo shows behaviour a field allowlist cannot produce: attenuation across hops, revocation fail-closed, receipts verified independently, a refused hostile peer; baseline-vs-layer differential report; README puts the limits next to the claims | Reframe the two-minute video around one refusal that the baseline arm allows, and show the receipt for it |
| R9 | Scope creep toward publishing an SDK as a product | Medium | Medium | `[D1]` and `[CONST §1]` declare SDK publication out of scope; T-200 is P2 and limited to a skeleton without publish | Stop the task at the first sign of registry work and return to P0 |
| R10 | The official validator appears late with unknown checks, after our freeze | Medium | High | Keep artifacts strictly additive over a conforming baseline; keep a replayable conformance run; avoid relying on undocumented behaviour | Reserve the last days (T-051) to run the validator the day it appears; conformant revert is one commit away because the baseline arm exists in `tests/baseline` |
| R11 | Upstream runtime changes under us (issues #32, #63 being fixed upstream mid-project) | Low | Medium | Vendor and pin the runtime commit in `vendor/` (T-000); adapters sit on documented hooks | Rebase to the new pinned commit only with a full conformance + guarantee run |
| R12 | A leak through an observability path nobody thought of (logs, error strings, receipt fields, rendered views) | Medium | High | SEC-OBS-01…03 scan captured artifacts; sanitised record builder; the guarantee-to-test gate (SEC-11) | Treat as a defect of the guarantee, fix the sanitizer, add the case to the negative suite, and report the gap honestly until closed |
| R13 | Spec baseline ambiguity (0.2 vs 0.3; spec not vendored here) | Low | Medium | `[P4]` is **approved and the baseline is pinned**: `fd872b9221aeb8ff762b75a5badbf84b23c133cc` (2026-11-10T15:50:31Z, `MVP Profile 0.2`, 6 November 2026); every `[SPEC §…]` citation resolves against it, the blob URL form is recorded and T-051 re-checks the baseline before submission; the maintainer statement is recorded as second-hand, not as equivalence | If the baseline and the rules' reference differ at submission, record the difference in `docs/spec-baseline.md`, re-run conformance against the pinned commit and report the difference instead of hiding it |
| R14 | A dependency is not authorised in time (a standard pure-JS Ed25519 implementation under `[P3]`) | Medium | Medium | `[D5]`: every dependency request goes to the owner with reason, size, licence and alternatives. `@biscuit-auth/biscuit-wasm` for `[P6]` is **already authorised by the owner** under `[D5]`/`[CONST §3]` and is **not installed yet** — it is installed when T-009 runs, so no authorisation is awaited for it | Use WebCrypto where available and declare the limitation where it is not (`[L9]`); for `[P6]` the fallback is the Ed25519 statement chain (S-m) if the spike fails |
| R15 | **The mediation proof of concept (T-004) fails**: a probe cannot be satisfied through the instance surface and `window.fetch` | Medium | Critical | T-004 is the first executable task after the skeleton and is a **blocking gate** (6.7.1): no core, adapter, scenario, evaluation or deployment implementation task starts until it passes; the exact probes are pre-specified (6.4.11) and the fallback ladder is written down (6.4.12) | Ascend one rung of the ladder (a) → (b) → (d); if (a) fails, the request to the owner is a **request to revise `[D3]`**, and the work stops at the gate: only the Phase 0 documents (T-005, T-006, T-007, T-009) may continue until the owner decides |
| R16 | **`[P6]`'s Biscuit spike fails on the technical side**: the browser bundle is too large, WebAssembly instantiation in a browser is unacceptable, or verification does not work inside the Cloudflare Function (Free plan: 10 ms CPU per invocation, `[O11]`) | Medium | Medium | `[P6]` is **approved conditional on the restored Phase 0 viability spike T-009** (2.0 h, **browser and Function**), which measures bundle size, browser instantiation and Function-side verification; S-s is reversed and S-x keeps the spike to a pass/fail verdict with no production integration in P0 | If the spike fails, the fallback is the minimal Ed25519-signed statement chain (T-013, S-m), documented honestly as a construction, not a standard, and the owner revisits `[P6]`; the policy engine stays in pure JavaScript either way |
| R17 | **The publisher-funded inference endpoint is abused and the budget is drained** — a botnet, an uncapped loop, a forged or replayed session token | Medium | High | The `NFR-11` abuse-control stack: signed short-lived session token on page load, hard caps (max output 400, max input 16,000, max 8 turns and 6 tool calls per session), per-IP counter, an **atomic global daily counter checked before every provider call**, kill switch, provider-side prepaid budget, and the **atomic, pre-call, fail-closed, cost-aware budget enforcement** of `NFR-13`/`INV-27` (a reservation equal to the worst-case cost of each request, released or reconciled against reported usage; a counter that cannot be read or updated refuses the call); the counter lives on the D1 binding scoped by **`[D7]`** to consumption control, budget enforcement and abuse prevention — counters and reservation rows only, never personal data, authorizations, credentials or conversations. Arithmetic on list prices (not a measurement): an uncapped loop at 60 requests/min ≈ $6/hour ≈ $147/day; with the caps ≈ $0.0018 per request and ≈ $1.08/hour per IP; a botnet is stopped at the daily cap ($2/day) | With the daily cap reached, no provider call is made and the deterministic scripted path serves the turn; the kill switch ends the spend; the Free-plan WAF rule is one rule with a 10 s window and per-data-centre counters (`[L22]`), so the D1 counter — not the WAF — is the bound |
| R18 | A stale or unavailable revocation list denies everything during judging (the accepted trade-off `[L15]`) | Medium | Medium | Static list on the issuing origin with a generous but declared `ttl`; reachability probe includes it; the failure mode is documented in the README and on the limits card | Publish a longer `ttl` for the demo window and say so; keep fail-closed rather than flipping the default, because a fail-open fallback would contradict `[CONST §2.V]` |
| R19 | A labelled literal reaches the model context through history, a template frame or a predicate | Medium | High | `LLM-01`–`LLM-04`; the invariant at the `engine.top.llm` wrapper, the redaction pass and `ADV-LLM-01`/`ADV-LLM-03`; residual attacks named in `[L13]` | Treat as a defect of the guarantee, fix the guard, add the case to the adversarial suite, and report the gap honestly until closed |
| R20 | An alternate channel or a redirect escapes the mediation: a 302/307 to an unpermitted origin, a `WebSocket`/`EventSource`/`sendBeacon`/form channel, or a worker-internal channel | Medium | High | Every channel enumerated with a declared disposition (`MED-09`, `IT-MED-09`); redirects re-evaluated as new destinations at the fetch wrapper (`MED-08`, `IT-MED-08`); the upstream MCP redirect gap `[O10]` is defended there because the module cannot be patched (`[D3]`) | Name the channel in `[L18]`/`[L19]` and in the README limits instead of implying `[G8]` covers it; add the case to the negative suite; if a channel cannot be refused, declare it unmediated |
| R21 | **Cloudflare Free-plan limits bite** (`[O11]`, `[O12]`, `[O13]`, `[L23]`): Pages Functions count against the Workers quota (100,000 requests/day, **10 ms CPU per invocation**, 50 subrequests); Ed25519 verification and certificate issuance inside a Function may exceed 10 ms CPU; a Durable Object **cannot be created inside a Pages project** and a strict cross-location limiter needs a Worker and/or the paid plan | Medium | High | Function work kept minimal (verify one signature, read/write one D1 counter, forward one provider call); the CPU cost is **measured** by the spike and the E2E run, never assumed (`SUB-QUOTA-01`, T-009); no design element depends on a Durable Object; the daily provider cap sits well below the Free quota | If a Durable Object is later required, **move the single MCP backend to a standalone Worker** (`[P1]`); or keep the key step in the browser with the pinned key; report quota headroom honestly in the README (`NFR-12`) |
| R22 | **`[P6]`'s dependency is authorised but not installed**: `@biscuit-auth/biscuit-wasm` is a new dependency; under `[D5]` and `[CONST §3]` the owner has **authorised** it, and installation is **deferred to the spike task** — nothing is installed now | Medium | Medium | T-009 is the only task that installs anything: the install, the lockfile entry, the bundle import and the measurements are all produced when it runs, under the recorded authorisation (NFR-03, 6.7.1); the rest of Phase 0 (T-005, T-006, T-007, T-000) proceeds independently | If the spike passes, Biscuit is adopted as `[P6]` proposes; if it fails, the Ed25519 statement chain (S-m) remains the P0 format and the owner revisits `[P6]` |
| R23 | **The D1 storage binding is extended beyond its approved scope** — for example to authorizations, conversation content, or the durable write-nonce replay store of `REV-09` arm (i) | Low | High | `[D7]` bounds the binding: consumption control, budget enforcement and abuse prevention **only**; it holds the daily counter, the per-IP counter and the proxy's budget reservation ledger and **never** personal data, authorizations, credentials or conversations; any extension needs the owner's explicit approval, and the schema and queries are reviewed with `SEC-SECRET-01`/`SEC-OBS-01` and at the T-036 acceptance review | A further use is a separate owner decision: `[D7]` does not authorize it, and the `REV-09` arm (i) replay store stays out of P0 by S-k (`[L21]`) |

---

## 6.11 Decision Log

No decision below is amended by this plan. An approved decision is recorded as approved and
must not be reopened without an owner request; a conditional decision is approved **only**
for the record that its stated test, spike or invariant passes; a proposed decision is the
owner's to approve, narrow or reject. **Nothing conditional reads as unconditional anywhere in
this document.**

**Decision register — status at revision 5** (the owner's eight decisions of 2026-12-15
applied, plus the four owner decisions recorded in this revision: the `@biscuit-auth/biscuit-wasm` authorisation deferred to T-009, `[D7]`, `NFR-13`/`INV-27`, and `constitution.md` at v1.1; the `[P#]` prefix is kept so citations elsewhere in the plan stay stable, and the
status is the register's):

| # | Decision | Status | Condition, if any | Record |
| --- | --- | --- | --- | --- |
| `[D7]` | Cloudflare D1 as a bounded storage binding of the **existing single backend** (not a second backend), scoped **exclusively** to consumption control, budget enforcement and abuse prevention; never personal data, authorizations, credentials or conversations | **approved** | — (a boundary, not a condition: it must not be extended to any other functionality without the owner's explicit approval, and it does **not** authorize the `REV-09` arm (i) replay store) | 6.11.1 |
| `[P1]` | Cloudflare Pages for the three origins; Cloudflare Functions for the single MCP backend | **approved** | — | 6.11.1 |
| `[P2]` | Publisher-funded inference; no API key in the client, ever | **approved** (funding model) | — the model and the budget are `[P9]`, proposed | 6.11.1 |
| `[P4]` | Pin an immutable specification baseline (`fd872b92`) | **approved** | — | 6.11.1 |
| `[P5]` | Scenario domain: relocation, **synthetic data only** | **approved** | — | 6.11.1 |
| `[P7]` | Opaque references resolved at render time, combined with context minimisation | **approved** | — | 6.11.1 |
| `[P3]` | Native WebCrypto for Ed25519; a standard fallback is added **only if** the compatibility test shows it is required | **approved, conditional** | the T-003 WebCrypto compatibility test | 6.11.2 |
| `[P6]` | Prioritize Biscuit for attenuated delegation | **approved, conditional** | the restored Phase 0 viability spike T-009 (**browser and Cloudflare backend** verification); the dependency is **authorised by the owner and not installed yet** — installation happens when T-009 runs | 6.11.2 |
| `[P8]` | Session-certificate endpoint and custody of the publisher root key in the Cloudflare secret store | **approved, conditional** | `CRY-10`/`INV-26` and its test `IT-CRY-10`: obtaining a certificate never by itself confers any permission over a protected resource | 6.11.2 |
| `[P9]` | Model recommendation, budget and abuse-control stack for the publisher-funded inference proxy | **proposed — NOT approved** | — | 6.11.3 |

### 6.11.1 Approved

**Approved decisions:** `[D1]`–`[D7]`, and `[P1]`, `[P2]`, `[P4]`, `[P5]`, `[P7]`.

The seven `[D#]` decisions (`[D1]`–`[D7]`) are **approved as they stand**; this revision does
not reopen any of the earlier six. `[D3]` gains a recorded condition that its own
justification omitted, not a change of
decision: see the note in its row and 6.4.12. Where a conditional or proposed decision
(`[P3]`, `[P6]`, `[P8]` conditional; `[P9]` proposed) touches an approved one, the approved one
wins until the owner decides — and a conditional decision is **not** in force beyond the
record of its condition passing.

**Note on `[CONST §3]` (the constitution is now v1.1).** The constitution recorded, as an
observation rather than a rule, that "no hosting provider, domain or deployment target has been
chosen yet". `[P1]` records the deployment platform chosen, and **`constitution.md` is amended to
v1.1 in parallel to record the chosen deployment platform and the storage-binding boundary of
the single backend (`[D7]`)**; this plan cites the amended text and does not amend the
constitution (`[CONST §5]`). The other constraints of `[CONST §3]` that bind these decisions
remain as they stand: the authorised package manager is pnpm, and **anything that adds a
dependency requires the owner's explicit authorisation first** — `[P6]`'s dependency is
**authorised** under that rule and is installed only when the spike task T-009 runs (NFR-03,
R22).

#### D1 — Hybrid scope: vertical product first, independent security core from day one

| Field | Content |
| --- | --- |
| Problem | Should the security mechanism be built as a general-purpose library first, or as part of a demo site? |
| Alternatives | (a) demo-only monolith; (b) library-first SDK; (c) hybrid: a complete vertical three-origin scenario as the primary product, with the security core built from day one as an independent, modular, testable library agnostic to the scenario, OAW integration only through adapters, and SDK publishing deferred |
| Decision | (c) hybrid |
| Justification | Satisfies `[CONST §2.II]` and `[CONST §2.VIII]` (the core must be testable with no page around it) while still producing a complete end-to-end product for the Design criterion; SDK work would consume budget the deadline does not have |
| Consequences and limitations | Two code bases to keep separated by a dependency rule; publishing the core as an SDK is deferred and must never compromise the product; a second-scenario test (T-203) is the only proof the core generalises while the SDK stays unshipped |
| Status | **approved** |

#### D2 — Decision engine in pure JavaScript with Ed25519-signed receipts

| Field | Content |
| --- | --- |
| Problem | In what should the decision engine be written, and how are decisions made verifiable? |
| Alternatives | (a) an external policy language or engine (dependency, possibly WASM); (b) pure JavaScript: label algebra, deterministic policy evaluator, attenuation, revocation; (c) prompt-level enforcement |
| Decision | (b), with Ed25519-signed receipts via a standard implementation, verifiable independently in the browser and in the MCP backend |
| Justification | No policy-language dependency, no WASM, no hidden semantics; the core's semantics stay inspectable and property-testable; Ed25519 is a standard primitive (`[CONST §2.VII]`) and can be verified independently on both sides of the boundary |
| Consequences and limitations | We own the policy document format and its documentation; WebCrypto Ed25519 is not universal, so `[P3]` is needed; a valid signature proves authorship, not correctness (`[L10]`). `[P6]` proposes a vetted WASM implementation for delegation-token verification only; the policy engine itself stays in pure JavaScript either way |
| Status | **approved** (unchanged by revision 2) |

#### D3 — Wrap the official reference runtime, do not fork it

| Field | Content |
| --- | --- |
| Problem | How does the layer attach to the reference runtime? |
| Alternatives | (a) fork and patch runtime internals; (b) wrap: use `onConsent`, `onActionConfirm`, `onLinkRequired` plus an additive layer over the single filtering point, keeping runtime modules otherwise intact; (c) replace the runtime with our own implementation |
| Decision | (b) — **conditional on the Phase 0 proof of concept (T-004)**, see the note below |
| Justification | Keeps the site recognisable to a future official validator and to the baseline arm; the runtime exposes a single filtering choke point (`filterSlyData()`) and three overridable hooks, which is enough; a fork would make the differential comparison meaningless and risk the Stage 1 gate. **Correction recorded in revision 2:** the choke point is *not* writable from outside (`[O1]`), so "which is enough" is a hypothesis, not an observation |
| Consequences and limitations | We inherit runtime limitations (hardcoded budgets, origin-granular peer policy, issue #63); every gap must be closed in the adapter layer and documented; a hostile update to the runtime would require re-verification. **`[D3]` is conditional, not proven:** mediation must be demonstrated by T-004 through the reachable instance surface and the `window.fetch` catch-all. If it fails, the 6.4.12 ladder runs and the owner is asked to revise `[D3]` before adapter work continues |
| Status | **approved, with the recorded condition that it depends on T-004** |

#### D4 — One peer exposes an MCP tool whose backend validates independently

| Field | Content |
| --- | --- |
| Problem | Does enforcement stay purely client-side? |
| Alternatives | (a) client-side checks only; (b) one peer exposes an MCP tool on a serverless backend that validates the attenuated authorization independently, not trusting client-side checks; (c) a general authorization server |
| Decision | (b) |
| Justification | `[CONST §2.V]` requires independent validation at least at one point; a serverless function is cheap, has no state, and demonstrates that the attenuated authorization is verifiable by a party that did not participate in the decision; a general authorization server is out of scope (`[CONST §1]`) |
| Consequences and limitations | Adds a hosted dependency during judging (R4); the serverless function must be reachable from the browser with CORS; it validates authorization only, not the whole policy |
| Status | **approved** |

#### D5 — pnpm, and every new dependency needs explicit authorisation

| Field | Content |
| --- | --- |
| Problem | Package manager and dependency policy. |
| Alternatives | (a) npm; (b) pnpm with explicit owner authorisation per new dependency; (c) no package manager |
| Decision | (b) |
| Justification | pnpm 12.21.0 is installed (`[CONST §3]`); every dependency enlarges the supply-chain surface and the review burden; the authorisation rule keeps the dependency list deliberate |
| Consequences and limitations | Some conveniences (test frameworks, bundlers) need a request each; the dependency list must be legible in the README |
| Status | **approved** |

#### D6 — Security coverage measured against declared guarantees, not lines of code

| Field | Content |
| --- | --- |
| Problem | What does "tested well enough" mean for a security project? |
| Alternatives | (a) line-coverage threshold; (b) coverage measured against the declared guarantees, with never-without-tests areas and property/invariant testing for the label algebra and attenuation; purely visual elements exempt |
| Decision | (b) |
| Justification | `[CONST §2.VIII]` and `[CONST §4]`: a line-coverage number says nothing about whether a promise holds; a guarantee-to-test matrix does; invariant and property tests target the two structures where a subtle bug is most dangerous |
| Consequences and limitations | Requires the threat model and guarantee list to exist before coverage can be claimed; a guarantee with no test blocks the claim; the matrix must be maintained as guarantees change |
| Status | **approved** |

#### D7 — Cloudflare D1 approved as a bounded storage binding of the single backend

| Field | Content |
| --- | --- |
| Problem | The abuse-control stack of `[P2]`/`[P9]` needs an **atomic** counter and an atomic pre-call budget reservation, and neither can live in Cloudflare KV (`[O12]`: eventually consistent, "up to 60 seconds or more" propagation, one write per second per key). Does storage inside the backend breach the out-of-scope clause `[CONST §1]` ("any backend other than the single MCP peer"), and if not, what may it hold? |
| Alternatives | (a) no storage at all — drop the atomic counter and the reservation and rely on the volatile per-data-centre WAF rule and the provider's prepaid budget; (b) **Cloudflare D1 as a storage binding of the existing single backend**, scoped exclusively to consumption control, budget enforcement and abuse prevention; (c) a second backend, a separate database service or a Durable Object |
| Decision | **(b), approved by the owner:** Cloudflare D1 is approved as a **storage binding of the existing single backend** — a D1 binding on the same Cloudflare Pages Function (`[P1]`) — **not a second backend**. Its scope is **exclusively** consumption control, budget enforcement and abuse prevention (`NFR-11`, `NFR-13`, `INV-27`) |
| Justification | The atomic pre-call check of `NFR-13`/`INV-27` cannot be served by an eventually consistent store (`[O12]`); D1 is strongly consistent and is a binding of the Function that already exists, so the single-backend constraint of `[CONST §1]` is unchanged — storage inside the one backend, not another backend. The recorded D1 tension of revision 5 (6.1.6) is hereby resolved by the owner |
| What D1 **may** hold | consumption, budget and abuse-control state only: the global daily counter, the per-IP counter (a hash of the client address) and the inference proxy's budget reservation/reconciliation ledger |
| What D1 **must never** hold | **never personal data, never authorizations, never credentials and never conversations** — no labelled value or anything derived from one, no receipt, no session key, no session token, no prompt or model output |
| Consequences and limitations | **The decision is bounded: D1 must not be extended to any other functionality without the owner's explicit approval.** It does **not** authorize the durable write-nonce replay store of `REV-09` arm (i): that is a **different** use — replay prevention, not consumption control — and it remains out of P0 by S-k (`[L21]`). D1's Free-tier limit of 100,000 row writes/day applies (`[O12]`, `[L22]`, `[L23]`). `constitution.md` is amended to v1.1 to record this storage-binding boundary of the single backend alongside the chosen deployment platform; this plan cites it and does not amend it (`[CONST §5]`) |
| Status | **approved** |

#### Approved decisions `[P1]`, `[P2]`, `[P4]`, `[P5]`, `[P7]` (recorded in numeric order inside 6.11.1)

#### P1 — Cloudflare Pages for the three origins; Cloudflare Functions for the single MCP backend

| Field | Content |
| --- | --- |
| Problem | Three sites must be on three distinct HTTPS origins so that cross-origin consent is real, and the single MCP backend needs a serverless home. No hosting provider or domain had been chosen when this decision was recorded (the `[CONST §3]` observation). GitHub Pages gives one origin per account. |
| Alternatives | (a) Cloudflare Pages (`<project>.pages.dev`) with Cloudflare Functions for the single MCP backend, (b) Netlify, (c) Vercel, (d) mixed providers, (e) one provider with three projects |
| Decision | **(a), approved:** three Cloudflare Pages projects, one per origin, and **Cloudflare Functions for the single MCP backend** (a Pages Function in the origin B project) |
| Encoded technical facts (observed, `[O11]`–`[O15]`) | Each Pages project is served at `<project>.pages.dev`, so **three projects give three distinct origins and no custom domain is required**; Pages Functions **count against the Workers quota** — Free: **100,000 requests/day**, **10 ms CPU**, **50 subrequests**; **secrets are encrypted bindings readable only on `context.env`, never from the browser** |
| Consequences and limitations | **A Durable Object cannot be created inside a Pages project**, and **Cloudflare KV is eventually consistent — "up to 60 seconds or more" propagation, and a limit of one write per second per key — so KV cannot host the single-use nonce store** (`[O12]`). If a durable store is wanted it is **D1** (strongly consistent, Free tier **100,000 row writes/day**) inside the Pages Function, or the MCP backend moves to a **standalone Worker** if a Durable Object is later required. Within P0 the write-nonce store stays out of scope (S-k, `[L21]`), and the D1 binding of the Function is an owner-approved decision in its own right — **`[D7]`**, scoped exclusively to consumption control, budget enforcement and abuse prevention (T-036) — which does **not** authorize the write-nonce store. The other Free-plan limits apply through the judging window (`[O13]`, `[L22]`, `[L23]`, R21); a project rename changes the origin and invalidates stored keys; three deployments to keep in step |
| Status | **approved** |

#### P2 — Publisher-funded inference, with no API key in the client

| Field | Content |
| --- | --- |
| Problem | Who pays for inference, and where does the provider key live? |
| Alternatives | (a) BYOK: the visitor supplies a key; (b) publisher-funded inference through the publisher's own proxy |
| Decision | **(b), approved for the funding model:** inference is **publisher-funded**; **no API key in the client, ever**; the Cloudflare Function holds the provider key as an **encrypted secret** readable only on `context.env` (`[O15]`) and is the only caller of the provider |
| Justification | A judge needs no key and no setup; the key never enters the repository, a manifest or a client bundle (`CON-08`, `NFR-05`, `SEC-SECRET-01`); `llm_config` stays declarative per network and carries no credential |
| Consequences and limitations | The publisher pays for the whole judging week, so the spend must be bounded: the **abuse-control stack** is mandatory — signed short-lived session token issued on page load, hard caps (max output 400 tokens, max input 16,000 tokens, max 8 turns and 6 tool calls per session), per-IP application counter, **atomic global daily counter checked before every provider call** (D1 inside the Pages Function; KV cannot do it, `[O12]`), kill-switch flag, provider-side prepaid budget as backstop (`NFR-11`, 6.9.3, T-036). Cloudflare's Free-plan limits are stated honestly (`[O13]`): WAF rate limiting is **one rule with a 10-second window** with a counter that lags a few seconds and is per data centre; Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan; Turnstile has a free plan but is not integrated in P0 (S-w). **The model choice and the budget numbers are NOT part of this decision — they are `[P9]`, proposed and not approved** (6.5.2, 6.11.3) |
| Status | **approved** (funding model); the model and the budget remain `[P9]`, **proposed** |

#### P4 — Pin an immutable specification baseline

| Field | Content |
| --- | --- |
| Problem | The maintainer states 0.2 and 0.3 are technically the same (repo discussion #54), the rules refer to the specification at the opening of submissions, and the spec is not vendored in this repository. |
| Alternatives | (a) pin an immutable commit and resolve every citation against it; (b) track the branch head |
| Decision | **(a), approved:** the normative baseline is the state at the opening of submissions, `fd872b9221aeb8ff762b75a5badbf84b23c133cc` (2026-11-10T15:50:31Z; the blob declares `MVP Profile 0.2`, 6 November 2026, Cognizant AI Lab) |
| Recorded verbatim with it | Current text `a0ceda34e4f2e653223e13e63282abc9b60eaf7c` (2026-11-19T03:32:01Z; declares `MVP Profile 0.3`, 18 November 2026 — the commit where 0.2 became 0.3, and the diff is link and typo fixes only, consistent with the maintainer's statement that the two are technically the same); first introduction of the file `a793734868a98ad0cf9d26ef3f3ee6596059e3dc` (2026-11-09, profile 0.2); repository `main` HEAD at the time of reading `5aa9057dbef821083660eedae26ed507f7c16784` (2026-12-15; spec blob identical to `a0ceda34`) |
| Citation resolution | **Every `[SPEC §…]` citation in this plan resolves against the pinned baseline commit `fd872b92`**, in blob URL form `https://github.com/cognizant-ai-labs/agentic-web/blob/fd872b9221aeb8ff762b75a5badbf84b23c133cc/docs/worldwide_agentic_web_mvp_spec.md` (also recorded in the source-abbreviation table at the top of the plan) |
| Consequences and limitations | A late upstream change requires conformance to be re-run against the pin and the difference recorded (R13); a clause whose number nobody has read is still cited as `[SPEC]` without a number (6.2.7) — a pinned commit says *which text*, not *which clause*; vendoring the spec adds a third-party file that must keep its licence and attribution. T-000 records the pin in `docs/spec-baseline.md` and T-051 re-checks it before submission |
| Status | **approved** |

#### P5 — Scenario domain: relocation

| Field | Content |
| --- | --- |
| Problem | Which concrete scenario demonstrates the guarantees in under two minutes and fits the four-call budget? |
| Alternatives | (a) relocation: sovereign personal-data wallet at origin A, relocation service at origin B with the MCP backend, transport company at origin C; (b) a hiring/CV scenario; (c) a health-records scenario; (d) a purely synthetic toy scenario |
| Decision | **(a), approved** |
| Justification | Naturally three-party, naturally involves sensitive labelled fields (address, income, identity documents, dates) and naturally benefits from attenuation (a transport company needs a subset of what a relocation service needs) and revocation (the person withdraws a consent before the quote is finalised) |
| Consequences and limitations | **The constraint is binding: synthetic data only — no real personal data may enter the fixtures, the demo or the repository**; a fixture that resembles a real person is a defect to replace, not a convenience. The vocabulary must not leak into `core/` (CORE-10) |
| Status | **approved** |

#### P7 — Keep labelled values out of the model context with opaque references resolved at render time

| Field | Content |
| --- | --- |
| Problem | A labelled field that is simply pasted into the prompt leaves through the model, which is the trivial bypass of any disclosure policy. What closes it? |
| Alternatives | (a) **Opaque references resolved at render time**: labelled values stay in a runtime-side vault, the model emits a reference token, the runtime substitutes the value after a policy check at the sink; (b) context minimisation alone (predicates, ranges, per-call ephemeral context); (c) trust the provider's terms; (d) ask the model not to repeat values |
| Decision | **(a) plus (b), approved:** opaque references resolved at render time, combined with context minimisation — the mechanism has prior art and no canonical name (Dual LLM `$VAR1`, PFI data IDs + `Dec`, Fides hidden variable names, CaMeL's interpreter), and we adopt it rather than inventing one |
| Justification | A value that never enters the model context cannot leave through it; the same mechanism also reduces prompt size and cost; (c) and (d) are contractual and prompt-level respectively and neither is a guarantee under `[CONST §2.III]` |
| Consequences and limitations | Requires a vault, a render sink with a policy check, conservative label propagation on model text and a redaction pass at the LLM wrapper (T-017, T-025); we still do not claim implicit-flow freedom or that free text carries no information (`[L7]`, `[L13]`); a provider still sees every predicate we send (`[L12]`) |
| Status | **approved** |

### 6.11.2 Approved conditional on a viability or compatibility test

**Approved conditional decisions:** `[P3]` on the WebCrypto compatibility test; `[P6]` on the
Biscuit viability spike; `[P8]` on the no-implicit-permission invariant. Each is approved
**only** in the sense that the named test, spike or invariant decides it: **none of the three
is unconditional and none may be described as approved without its condition.** If a condition
fails, the fallback named in its row applies and the owner is asked to revisit the decision.

#### P3 — Native WebCrypto, with a standard fallback only if a compatibility test requires it

| Field | Content |
| --- | --- |
| Problem | WebCrypto Ed25519 is not universal across browsers (the support floor is already noted in `[L9]`/`[L17]`), and receipts need Ed25519. |
| Alternatives | (a) native WebCrypto, adding a standard fallback implementation only if the compatibility test shows it is required (a fallback would need authorisation under `[D5]`); (b) declare the limitation and verify receipts only where support exists |
| Decision | **(a), approved CONDITIONAL ON THE T-003 COMPATIBILITY TEST**: native WebCrypto is the path; **a standard fallback implementation is added only if the compatibility test shows it is required** — and then only as a standard implementation, never an in-house scheme, and only with the owner's explicit authorisation under `[D5]` |
| Justification | `[CONST §2.VII]` forbids an in-house algorithm, so the only technical fix is a standard implementation; paying for that dependency is justified only if the test shows it is needed |
| Consequences and limitations | **The condition is part of the decision:** no fallback is installed, and no fallback dependency is requested, unless the T-003 evidence shows a target browser lacks Ed25519; if the test shows it is not required, the limitation stays declared in `[L9]` next to the claim (`[L17]`, one primary browser). T-003 is 1.5 h (S-t reversed). If the test shows a fallback IS required, adding it is a new dependency needing the owner's authorisation |
| Status | **approved, conditional on the T-003 WebCrypto compatibility test** |

#### P6 — Prioritize Biscuit for attenuated delegation, conditional on a restored Phase 0 viability spike

| Field | Content |
| --- | --- |
| Problem | Which mechanism carries an authorization that attenuates offline and verifies independently on **both** sides of the boundary? |
| Alternatives | (a) **Biscuit** (`@biscuit-auth/biscuit-wasm` 0.6.0): Ed25519/ECDSA-P256 root, offline append-only blocks where adding a block can only restrict, authorizer-supplied ambient facts, revocation lists of block signature bytes; (b) a **minimal Ed25519-signed statement chain**; (c) UCAN v1.0.0-rc; (d) macaroons, SD-JWT+KB-JWT, ZCAP-LD, GNAP/OAuth Token Exchange+RAR, plain signed-JWT chains — all rejected with reasons in 6.4.13 |
| Decision | **(a) prioritized, approved CONDITIONAL ON THE RESTORED PHASE 0 VIABILITY SPIKE (T-009)**: Biscuit is the prioritized delegation token **if** the spike validates browser bundle size, WebAssembly instantiation in a browser and verification inside the Cloudflare Worker/Pages Function. If the spike fails, the fallback is the minimal Ed25519-signed statement chain (T-013, S-m), documented honestly as a construction built on a standard primitive and **not** as a standard, and **the owner revisits `[P6]`** |
| Justification | Biscuit is the only candidate that combines an asymmetric root (a serverless backend cannot mint tokens, unlike macaroons), offline attenuation with the restriction-only property, and authorizer-supplied ambient facts for audience/action/purpose; UCAN fits but is at rc and mandates a reachable revocation store, which cuts against offline verification |
| **Dependency authorisation (recorded — no longer blocking)** | **Installing `@biscuit-auth/biscuit-wasm` is a NEW DEPENDENCY.** Under `[D5]` and `[CONST §3]` the owner has **authorised** it; it is **not installed yet** — the install, the lockfile entry and the bundle import happen when the spike task T-009 runs, and nothing is installed before that (R22, NFR-03) |
| Consequences and limitations | **S-s is reversed:** the spike is back in Phase 0 at 2.0 h and covers **both sides of the boundary** (browser and Cloudflare Function); the Function's Free-plan CPU budget is 10 ms per invocation, so the Function-side verification cost is part of the verdict, not an assumption (`[O11]`, `[L23]`). S-x keeps the spike to a pass/fail verdict: no production integration of Biscuit into `core/` or `adapters/` in P0. The fallback is a documented construction and must be labelled as one; the policy engine itself remains pure JavaScript (`[D2]`) |
| Status | **approved, conditional on the T-009 Biscuit viability spike — browser and Cloudflare backend verification both required; the dependency is authorised by the owner and its installation is deferred to the task** |

#### P8 — Session-certificate endpoint and custody of the publisher root key, conditional on no implicit permission

| Field | Content |
| --- | --- |
| Problem | A browser-only issuer without accounts cannot bind its ephemeral session key to the publisher root, and the publisher root private key needs a custody location that is neither the repository nor the client bundle. |
| Alternatives | (a) **one** session-certificate endpoint on the **existing** serverless MCP peer (a Cloudflare Pages Function, `[P1]`), issuing a short-lived, narrowly scoped certificate over the same Ed25519 statement-chain format as the delegation token, with the publisher root private key in the **Cloudflare secret store** as an encrypted binding readable only on `context.env`; (b) no certificate at all — the session key stands alone and nothing binds it to the root; (c) a second backend or an account service |
| Decision | **(a), approved CONDITIONAL ON THE INVARIANT BELOW:** the session-certification endpoint and custody of the publisher root key in the Cloudflare secret store are approved **provided that obtaining a certificate never by itself confers any permission over a protected resource** |
| **Condition turned into a requirement and an invariant** | Requirement **`CRY-10`**, invariant **`INV-26`**: the certificate **authenticates a key and nothing else**; every protected operation still requires **its own policy decision and its own explicit grant**; the certificate is never an authorization, an attenuation or a grant, and no code path reads a certificate as permission. Test **`IT-CRY-10`**: a freshly certified session with **no grant** is denied on **every** protected operation. **If that invariant cannot hold, this decision is not approved in practice** |
| Justification | Without a binding a session key proves nothing about the issuer; the endpoint stays inside the "single MCP peer" boundary of `[CONST §1]`; the root key never enters the repository, a build artefact, a published manifest or a client bundle (`CRY-07`) |
| Consequences and limitations | The certificate **authenticates the key, not the person** (`[L20]`): there is no user authentication; the Cloudflare secret store and its Free-plan limits are a hosting dependency (`[O11]`, R4, R21); loss of the root key invalidates every chain and requires redeployment (`CRY-09`); the certificate is scope-limited and short-lived, and **confers no permission (`CRY-10`, `INV-26`)** |
| Status | **approved, conditional on `CRY-10`/`INV-26` and its test `IT-CRY-10`** |

### 6.11.3 Proposed (awaiting owner approval — none is approved)

#### P9 — Model, budget and abuse-control stack for the publisher-funded inference proxy

| Field | Content |
| --- | --- |
| Problem | `[P2]` is approved for the funding model but fixes neither the model nor the spend. Which models, what budget, and what stops the bill? |
| Alternatives | (a) no named model and no explicit budget, relying on the platform; (b) a named primary and fallback model with a hard judging-week cap, a daily cap and a project budget, backed by the abuse-control stack; (c) choosing a model only at T-008 from list prices |
| Decision | **Proposed, NOT approved:** (b) — the research recommendation: primary model `claude-haiku-5-5` at **$0.10 in / $0.50 out per million tokens**, fallback `openai/gpt-6-luna` at the **same list price**; budget **$10 hard cap for the judging week**, **$2/day**, **$25 for the whole project** ($10 development + $10 judging + $5 buffer) |
| Arithmetic (arithmetic on list prices — **no measurement exists**) | A 5-turn session with 3 tool calls is about **8 model calls** and roughly **15,000 input / 1,800 output tokens** ≈ **$0.0024** per session; **200 sessions** ≈ **$0.48** expected; **1,000 sessions** ≈ **$5.00** high case; an uncapped loop at **60 requests/min** ≈ **$6 per hour** and ≈ **$147 per day**; with the 16,000 input cap, 400 output cap and 10 requests/IP/min the worst case is ≈ **$0.0018 per request** and ≈ **$1.08 per hour per IP**; an **atomic global daily counter** stops a botnet at **$2/day** |
| Abuse-control stack (recorded here and required by `NFR-11`, T-036) | A **signed short-lived session token** issued on page load; **hard caps** — max output **400** tokens, max input **16,000** tokens, max **8** turns and **6** tool calls per session; a **per-IP application counter**; a **global daily counter checked before every provider call**; a **kill-switch flag**; and the **provider-side prepaid budget** as backstop |
| Justification | The expected and high-case costs are far below the budget; the caps bound the worst case to a small per-request figure; the global daily counter is the control a botnet cannot bypass, because it is checked before every provider call |
| Consequences and limitations | Cloudflare's Free-plan limits are what make the stack necessary rather than optional: WAF rate limiting on Free is **one rule with a 10-second window**, with a counter that lags a few seconds and is per data centre; Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan; Turnstile has a free plan but is not integrated in P0 (S-w, `[L22]`). The daily counter is an **atomic** counter in D1 inside the Pages Function because Cloudflare KV is eventually consistent ("up to 60 seconds or more", one write per second per key) and cannot hold it (`[O12]`). Until the owner approves `[P9]`, the caps are mandatory while the numbers are not committed |
| Status | **proposed — NOT approved** |

### 6.11.4 Register: observations, hypotheses, undemonstrated guarantees and decisions

The categories are kept apart on purpose. A `[D#]` is approved; `[P1]`, `[P2]`, `[P4]`, `[P5]`
and `[P7]` are **approved**; `[P3]`, `[P6]` and `[P8]` are **approved conditional** on the test,
spike or invariant named in 6.11.2; `[P9]` is **proposed** and nothing else.
An `[O#]` is an observation: `[O1]`–`[O9]` are facts about the upstream runtime verified by
reading it; `[O10]`–`[O14]` are recorded from the owner's review and are **not re-verified
locally** (provider and specification sources); `[O15]` is a provider fact recorded from the
owner's review. An `[H#]` is unproven and
must be tested. A `[G#]` is declared by the threat model and **not yet demonstrated**.

**Observations (`[O#]`): upstream runtime code (`[O1]`–`[O9]`, verified by source reading) and hosting/specification sources (`[O11]`–`[O15]`, recorded from the owner's reading and **not re-verified locally**)**

| # | Observation | Consequence |
| --- | --- | --- |
| `[O1]` | Every runtime-to-runtime edge is an ESM named import binding; no `import * as`, no import map. `filterSlyData` and `dispatchToolCall` are module-level functions called as bare identifiers (`filterSlyData(ctx.slyData, allowedDownstreamSly(...))`, `await dispatchToolCall(callCtx, call.entry, ...)`). Namespace objects and named import bindings are read-only from outside; assigning `kernel.filterSlyData` throws `TypeError` and would be ineffective because call sites bind at instantiation | Module-level monkey-patching is **impossible**; mediation must use the instance surface and `window.fetch` (`MED-01`, `[D3]` conditional) |
| `[O2]` | `index.js` `boot()` returns `{ engine, trace, actions }` and sets `window.__nsweb = { engine, trace }`. `engine.onConsent`, `engine.onLinkRequired`, `engine.onActionConfirm` are plain writable instance properties set in the `Engine` constructor; `ui.js` `mountApp` writes each exactly once; the official example site reassigns `onConsent`/`onActionConfirm` **after** `boot()` | Post-mount replacement is supported by the code (`adapters/consent`) |
| `[O3]` | `engine.js` `requestConsent`: `if (typeof this.onConsent !== "function") return "allow"` and `return decision \|\| "allow"` — any falsy return allows | A missing hook means **allow**; the layer must install all three and treat unset/throwing as refuse (`INV-16`) |
| `[O4]` | Reachable instance surface: `engine.resolveRemote`, `engine.resolveMcp`, `engine.registry` (`RemoteRegistry`, `.set`/`.get`, `.cache` Map `origin::name -> Session`), `engine.sandbox` (`ToolSandbox.invoke`), `engine.actions` (`ActionRegistry.execute`), `engine.consent`, `engine.runtimeAllowedPeers`, `engine.top.{network, manifest, llm}`, `engine._compile` | The mediation attachment points (`MED-01`, `MED-03`) |
| `[O5]` | Every outbound network call is a bare global `fetch`: `remote.js` (×2), `mcp.js`, `llm.js` (`${baseUrl}/chat/completions`), `engine.js`, `sandbox.js`, `runner.js`, `action-transport.js`, and the LangChain bundle resolves `fetch` lazily | `window.fetch` is a catch-all for every request and response, but cannot see intent; it must reproduce a readable `Response` body because `llm.js` `_readSse` consumes `resp.body.getReader()` (`MED-05`) |
| `[O6]` | Declarative-only control already exists and is partial: `manifestAllowsPeer` + `_assertAllowedPeer` on every `resolveRemote`/`resolveMcp`; `filterSlyData` driven by `allowedDownstreamSly`/`allowedFromDownstreamSly`/`allowedUpstreamSly`; `websiteToolRefusal` checks `manifest.actions.agentTools`; `ActionRegistry.register` validates `effect`/`availability`/`callerOrigins` | It cannot inspect request or response content, cannot see LLM router calls, and does not stop a same-origin MCP call; it is the floor and it is what the baseline arm may use (6.8.4) |
| `[O7]` | `actions.module` + `registerActions(actions)` receives every website action execution and can inspect or mutate args, or throw to refuse | A refusal surfaces as a receipt with `status:"unknown"`, not a clean skip |
| `[O8]` | The page loads the ES modules directly: `<script type="module" src="site.js">` then `await import("./runtime/index.js")`, all internal specifiers relative | A wrapper module at the same path *would* be honoured, but changes the shipped file set (rename `kernel.js` to `kernel.orig.js` plus a shim) — fallback (b) of 6.4.12, not the default |
| `[O9]` | PR #154 (merged) made consent-card ordering load-bearing: `dispatchToolCall` consumes the remote budget **before** the card and calls `releaseRemoteBudget` on decline. Issue #63 (open) lists four conformance gaps; PR #175 (open) fixes one; issue #32 (open) asks for exactly these hooks | A hook returning `"decline"` must be aware of the ordering (`MED-04`, `IT-MED-04`); the open issues corroborate the need for the layer and the risk of relying on runtime behaviour we do not control |
| `[O10]` | **Reported upstream gap, recorded from the owner's review and pending source confirmation in T-004**: MCP redirects are followed without review, so a 302/307 from an MCP endpoint to a different origin is not re-evaluated by the runtime, despite the specification requiring it (`MED-08`) | We cannot patch the runtime module (`[D3]`), so the layer defends at its own fetch wrapper: `redirect: "manual"`, re-evaluate the new origin as a new destination, deny when unpermitted (`MED-08`, `[H7]`); residual limit `[L18]`. Source confirmation in the pinned runtime is part of T-004 |
| `[O11]` | **Cloudflare Pages** (`[P1]`, recorded from the owner's reading of the provider documentation): each Pages project is served at `<project>.pages.dev`, so three projects give three distinct origins with no custom domain; **Pages Functions count against the Workers quota** — Free: **100,000 requests/day**, **10 ms CPU**, **50 subrequests** | Three origins without buying a domain; the Function work (certificate issuance, MCP validation, inference proxy) must fit 10 ms CPU per invocation — a stated limit (`[L23]`, `NFR-12`), not an assumption (R21) |
| `[O12]` | **Durable Objects cannot be created inside a Pages project.** **Cloudflare KV is eventually consistent** — "up to 60 seconds or more" propagation, and a limit of **one write per second per key**. **D1 is strongly consistent**, Free tier **100,000 row writes/day** | **KV cannot host the single-use nonce store**, and cannot hold an atomic counter; a durable store inside the Pages Function is D1, or the MCP backend **moves to a standalone Worker if a Durable Object is later required**. In P0 the write-nonce store stays out of scope (S-k, `[L21]`); D1 is used only as the inference proxy's budget and abuse-control binding, whose scope the owner fixed in `[D7]` (T-036) |
| `[O13]` | **Cloudflare Free-plan abuse-control limits**: WAF rate limiting on Free is **one rule with a 10-second window**, the counter **lags a few seconds** and is **per data centre**; **Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan**; **Turnstile has a free plan** | The caps, the atomic global daily counter and the provider-side prepaid budget — not the WAF rule — are what bound the spend (`[L22]`); Turnstile is not integrated in P0 (S-w) |
| `[O14]` | **Specification commits** (`[P4]`): opening-of-submissions state `fd872b9221aeb8ff762b75a5badbf84b23c133cc` (2026-11-10T15:50:31Z, blob declares `MVP Profile 0.2`, 6 November 2026, Cognizant AI Lab) — pinned as the normative baseline; current text `a0ceda34e4f2e653223e13e63282abc9b60eaf7c` (2026-11-19T03:32:01Z, `MVP Profile 0.3`, 18 November 2026, the commit where 0.2 became 0.3, diff link and typo fixes only, consistent with the maintainer's statement); first introduction of the file `a793734868a98ad0cf9d26ef3f3ee6596059e3dc` (2026-11-09, profile 0.2); repository `main` HEAD at the time of reading `5aa9057dbef821083660eedae26ed507f7c16784` (2026-12-15, spec blob identical to `a0ceda34`) | Every `[SPEC §…]` citation resolves against `fd872b92` in blob URL form; the 0.2/0.3 equivalence stays a second-hand statement, not a normative one |
| `[O15]` | **Cloudflare secrets** (`[P2]`): secrets are **encrypted bindings readable only on `context.env`** inside the Function, never from the browser | The provider API key lives only there; no key in the client, ever (`CON-08`, `NFR-05`, `IT-PROXY-02`) |

**Technical hypotheses (`[H#]`, unproven, to be tested)**

| # | Hypothesis | Tested by | Status |
| --- | --- | --- | --- |
| `[H1]` | A `window.fetch` wrapper can mediate every outbound request and reproduce a readable `Response` body for `_readSse` without changing observable turn behaviour | T-004 probes P-1, P-5 (`IT-MED-01`, `IT-MED-05`) | **unproven** |
| `[H2]` | Wrapping `engine.registry.set` (or `Session.invoke`) observes and filters a peer's returned `sly_data`, and replacing `onActionConfirm` forces confirmation for `effect === "write"`, with no runtime source edit | T-004 probes P-2, P-3 (`IT-MED-02`, `IT-MED-03`) | **unproven** |
| `[H3]` | An `onConsent` hook returning `"decline"` releases the remote budget as PR #154 intends (`[O9]`) | T-004 probe P-4 (`IT-MED-04`) | **unproven** |
| `[H4]` | Biscuit WASM bundle size, browser WebAssembly instantiation and verification inside the Cloudflare Worker/Pages Function are acceptable for `[P6]` | T-009 (restored at 2.0 h by reversing S-s; **dependency authorised by the owner, installation deferred to the task**) | **unproven, planned** |
| `[H5]` | Opaque references resolved at render time close the trivial model-context bypass within the 90 s / 24-agent-call budget | T-017, T-025 (`ADV-LLM-01`, `UT-LLM-02`) | **unproven** |
| `[H6]` | A static revocation list with publisher-declared `ttl` on the issuing origin is fetchable with CORS inside the turn budget | T-014 (`IT-REV-05`) | **unproven** |
| `[H7]` | A `window.fetch` wrapper can issue requests with `redirect: "manual"` and re-evaluate a 3xx to a different origin as a new destination without breaking the runtime's own fetch call sites or the SSE reader | T-026 (`IT-MED-08`) | **unproven** |
| `[H8]` | A Cloudflare Pages Function on the Free plan (10 ms CPU per invocation, 50 subrequests) can do its share inside that CPU budget — verify one Ed25519 signature, read and write one D1 counter, forward one provider call | T-009 (Function side); `SUB-QUOTA-01`; no measurement exists yet | **unproven** |
| `[H9]` | The abuse-control stack (`NFR-11`) and the **atomic, pre-call, fail-closed, cost-aware budget gate** (`NFR-13`, `INV-27`) hold the spend: the check and the reservation are one atomic operation before every provider call, an unreadable or unwritable counter refuses the call, and the reservation is the worst-case cost of the request — even under concurrent requests | T-036 (`UT-PROXY-01`, `IT-PROXY-02`, `UT-BUDGET-01`, `IT-BUDGET-02`) | **unproven** |

**Guarantees declared and demonstrated in the light of Phase 3–4 results (`[G#]`)**

Every guarantee in 6.6.3 — `[G1]`…`[G9]` — was marked not yet demonstrated when this plan was
written; in the light of the Phase 3–4 results `T-043` marks them as follows (full evidence
table in `docs/evidence/T-043-threat-model-revision.md`; observed runs `pnpm test`,
`node scripts/conformance.mjs`, `node scripts/live-probes.mjs --self-test`,
`node scripts/guarantee-matrix.mjs`; limits `[L1]`–`[L23]` unchanged, no new limit found):
`[G1]` **demonstrated** (`E2E-SCN-01` positive; `E2E-SCN-02`, `ADV-PEER-01`, `IT-CRY-10`
negative; `IT-FLOW-01` unresolved, carried by `E2E-SCN-02`); `[G2]` **demonstrated**
(`PT-ATT-01` positive; `PT-ATT-02`, `PT-ATT-03`, `ADV-PEER-01`, `IT-CRY-03` negative); `[G3]`
**demonstrated** (`UT-DEC-02` positive; `ADV-MODEL-01`, `IT-MED-01` negative; polarity
discrepancies `IT-MED-01`/`UT-DEC-01` reported); `[G4]` **demonstrated** (positive behaviour in
`UT-REV-01`, `IT-CRY-03`; negative `UT-REV-01/04/06/07/08/09`, `IT-REV-08/09`; `IT-REV-03`,
`IT-REV-05` unresolved, behaviour exercised by `UT-REV-01`/`IT-CRY-03` and
`UT-REV-04`/`UT-REV-08`); `[G5]` **demonstrated** (`UT-RCP-01` positive; `UT-RCP-02/03/05/06/08`
negative; `IT-RCP-04` unresolved, `IT-RCP-07` unresolved gap reported); `[G6]` **demonstrated**
(confirmation-shown in `IT-MED-03`, `UT-ACT-01`; negative `UT-ACT-01`, `IT-MED-03`;
`E2E-SCN-05` unresolved, carried by `IT-MED-03`); `[G7]` **demonstrated** (`SEC-OBS-01`
positive; `SEC-OBS-02`, `SEC-LLM-05` negative; `SEC-OBS-03` unresolved, assertions in
`SEC-OBS-01`/`ADV-MODEL-01`); `[G8]` **demonstrated** (`IT-CHOKE-01/02` positive; `UT-FC-01`,
`IT-FC-02`, `IT-MED-06/07/08/09` negative; polarity discrepancies `IT-MED-01…05` reported);
`[G9]` **demonstrated at declared sinks only** (`ADV-LLM-01`, `UT-LLM-02` positive;
`ADV-LLM-03`, `UT-LLM-04`, `SEC-LLM-05` negative; `SEC-LLM-06` unresolved; limits `[L7]`/`[L13]`
apply).

**Decisions**: `[D1]`–`[D7]` approved (`[D7]`: Cloudflare D1 as a bounded storage binding of the single backend); `[P1]`, `[P2]`, `[P4]`, `[P5]`, `[P7]` **approved**;
`[P3]`, `[P6]`, `[P8]` **approved conditional** (6.11.2); `[P9]` **proposed, not approved**
(6.11.3).

---

## 6.12 Submission Checklist

Built from `[HACK §Deliverables]`, `[HACK §Submission Instructions]`, `[HACK §Restrictions]`
and `[HACK §Presentation, Demo or Interview]`. Nothing exists yet: every item is unchecked
except S6, which is declared **not applicable** by the scope simplification 6.7.2 (S-g) and is
not a completed deliverable. Each item names a verification step so completion can be
evidenced rather than asserted.

| # | Deliverable / requirement | Format and constraint | Verification step | Done |
| --- | --- | --- | --- | --- |
| S1 | Public URL of the compliant working website | Three public HTTPS origins on three Cloudflare Pages projects (`<project>.pages.dev`, `[P1]` approved), reachable without account, payment or barrier through the judging window | `CT-MAN-01` and `CT-SEC-01` probes pass on all three; reachability probe from a clean browser profile | - [ ] |
| S2 | Public manifest and network JSON, runtime and interaction interface | `agent-manifest.json` at each base with CORS; resolved `<network>.network.json`; `links.json` `version: 1`; `<site>/runtime/` ESM bundle; a page for a person and an invocation path for an agent | `build_network.mjs --check`, `check_partner.mjs`, `validateNetwork()`, CT-TOL-01/02, CT-LINK-01/02, `E2E-SCN-01` | - [ ] |
| S3 | English project description | Explains capabilities, behaviour, audience, and the limits `[L1]`–`[L23]` next to the claims | Review against 6.6.3; every claim maps to a test ID in 6.8; no `[H#]` presented as a finding | - [ ] |
| S4 | Public YouTube demo | Under two minutes; the participant's own explanation; not AI-generated narration; real browser execution | Playback check: duration < 2:00, own voice, real cross-origin turn plus a refused adversarial attempt, public or unlisted-public visibility | - [ ] |
| S5 | At least one website screenshot | Real UI, English | Screenshot shows the inspector or a consent prompt with destination and arguments | - [ ] |
| S6 | Otari account email and brief feedback — **only if Otari is used** | Email plus a short problem/improvement note | **Not applicable by the scope simplification 6.7.2 (S-g): Otari is not used, T-201 is retired, and the field is left empty (BR-04)** | - [x] declared N/A |
| S7 | Optional: additional community tool or service links | — | Only if a real one exists; not a promise | - [ ] |
| S8 | Recommended: public source repository | License, NOTICE, README, reproducible setup, test instructions | `CT-REPRO-01` from a clean clone; `SEC-SECRET-01` clean; licence register present | - [ ] |
| S9 | Free public access maintained through judging; no substantive change after the deadline | Artifacts frozen at submission; only narrowly authorised corrections | `SUB-FREEZE-01`: digest list recorded; reachability probe through the judging window | - [ ] |
| S10 | No unlicensed third-party material; respect third-party IP and privacy | Every dependency and asset has a recorded licence; **synthetic data only — no real personal data may enter the fixtures, the demo or the repository (`[P5]`)** | Licence register review; grep for asset provenance; fixture review against the synthetic-only rule | - [ ] |
| S11 | No secrets in public artifacts or the repository; no private key in any published artifact, build output or client bundle (`CRY-07`); no bypass of browser security | `llm_config` without keys; `.env` ignored; the publisher root key and the **provider API key** live only in the Cloudflare secret store as encrypted bindings readable on `context.env` (`[P2]`, `[O15]`); no API key in the client, ever | `SEC-SECRET-01` pattern scan across repo, build output and published artifacts; `IT-PROXY-02` confirms the client holds no key | - [ ] |
| S12 | English throughout | UI, description, video, docs | `SUB-12-01` review | - [ ] |
| S13 | Devpost submission completed before 2027-01-11 17:00 CET | All required fields filled; a saved draft is not a submission | Submission confirmation captured with a timestamp; field-by-field review against S1–S8 | - [ ] |
| S14 | Judging-window readiness | No supply-side limit (quota, cold start, expiring key, exhausted budget) can take the entry offline: the Free-plan quota headroom is recorded (`NFR-12`), the daily inference cap and kill switch are set, and the revocation list's `ttl` covers the window | `E2E-SCN-01` run against the live origins on the submission day and again during judging; revocation list reachable and fresh; `SUB-QUOTA-01` counts recorded | - [ ] |
| S15 | Evidence pack in the repository | Conformance output, test counts, benchmark report, environment versions | Recorded with candidate identity and date; states what remains unverified | - [ ] |

---

## 6.13 Presentation & Defense

**Status of results: none.** No metric, score, benchmark comparison or timing exists yet. Every
claim below is something the owner must be able to **defend**, with the test ID that supports
it. A claim without a test ID must not be made in the video or the submission text
(`[CONST §2.VIII]`).

### 6.13.1 What two minutes must show

Official constraints: under two minutes; the participant's own explanation (not AI-generated
narration); real execution in a browser; link in the entry (`[HACK §Presentation]`). The
judges need not watch beyond the duration, so the story must land early.

| Beat | Time budget | What is on screen | What is said | Claim defended by |
| --- | ---: | --- | --- | --- |
| 1. The problem in one sentence | 0:00–0:15 | The three origins and the flow inspector | Different sites' agents cooperate across origins; a consent dialog at origin level does not tell you which field crossed where, or who may narrow that permission | 6.1.1; `[RT kernel.js]` `validateNetwork()` scope; `[RT]` `allowed_peers` origin granularity |
| 2. A cross-origin turn that works | 0:15–0:45 | Origin A starting the task; one call to origin B and one to origin C, within the runtime budgets, with a real attenuation and a denied onward flow | Destination and fields are shown before sending; the inspector shows each hop, its labels, its decision and its receipt; labelled values never appear in the prompt | `E2E-SCN-01`, `E2E-SCN-04`, `IT-MED-01` |
| 3. A refusal a field allowlist cannot produce | 0:45–1:10 | A hostile peer asking for a field outside its authority; an attempt to widen a permission; the refusal and its receipt | The narrow-on-delegation property and fail-closed refusal; the registry makes a refusal a decision with provenance, not a silent failure | `ADV-PEER-01`, `PT-ATT-01…03`, `UT-REV-01` |
| 4. Provenance you can verify | 1:10–1:35 | The receipt verified independently, with no server told to trust it | The MCP backend validates the attenuated authorization independently; the same receipt verifies in the browser and in Node; a valid signature proves who said what, not that the decision is right | `IT-MCP-01`, `UT-RCP-01`, `IT-RCP-04`, `[L10]` |
| 5. What it is not | 1:35–1:50 | One honest limits card | It is not prompt-injection immunity; the guarantee ends when data leaves the browser in cleartext; a compromised browser is not protected; the manifest is public; revocation is enforced only where the verifier consults the source and a disconnected verifier is bounded by expiry; no write is performed unless it is idempotent by construction; the session certificate authenticates a key, not a person **and confers no permission**; a provider that sees a prompt has received what was in it; **the publisher-funded proxy is capped, not unbreakable — abuse control is application-level on a free plan** | `[L1]`–`[L23]` |
| 6. Close | 1:50–2:00 | The repository and the demo URL | The core is a library that runs with no page around it; every guarantee listed has a positive and a negative test | `SEC-AGN-01`, `GUARANTEE-MATRIX-01`, 6.8 |

### 6.13.2 What the owner must be able to defend without notes

| Topic | Defensible position |
| --- | --- |
| Architecture and execution flow | Four layers, one-way dependency: pure core ← OAW adapters ← scenario; mediation at the reachable instance surface plus the `window.fetch` catch-all, because the module-level choke point is not writable (`[O1]`); the synchronous `mediate()` and the asynchronous receipt are separate steps |
| Why not fork the runtime | `[D3]`: keeps the site recognisable to a validator and to the baseline arm; the reachable hooks and a fetch catch-all suffice — **and this is a hypothesis until T-004 passes**; a fork would invalidate the differential comparison |
| Why the model never decides | `[CONST §2.III]`: deterministic enforcement from declared policy and observed data; prompt-level enforcement is not a guarantee |
| Attenuation and revocation | Monotonic narrowing (`PT-ATT-01…03`); signature-chain validity and current status at time T are separate predicates; the revocation source is a static list published by the issuing origin **at `/.well-known/agent-sovereignty-revocation.json` on its own origin, signed by the same Ed25519 issuer key over the RFC 8785 canonical form, with `issuer`/`kid`/`serial`/`issued_at`/`next_update`/`ttl`/`entries[]`, entries as digests of random capability identifiers, `ETag` revalidation, monotonic `serial`, a publisher-declared `ttl`, our max-staleness bound as **our policy profile and not a normative requirement**, and no standard mandating fail-closed — we chose it, with the availability cost accepted (`[L15]`)**; a disconnected verifier is bounded by expiry (`[L8]`, 6.6.9) |
| Key lifecycle and custody | The publisher root key (Ed25519) is generated offline and lives only in the Cloudflare secret store as an encrypted binding readable on `context.env`; the browser session holds a non-extractable WebCrypto ephemeral key (`extractable: false`), kept in memory or an IndexedDB structured clone, never in `localStorage` bytes, a cookie or a URL; no private key in any published artefact (`CRY-07`); the session certificate binds the session key to the root but **authenticates the key, not the person** (`[L20]`) **and confers no permission — `CRY-10`/`INV-26`, the condition on the approved-conditional `[P8]`**; `kid` rotation overlaps, losing the session key costs only the session, losing the root needs redeployment (`CRY-09`, 6.6.10) |
| Redirects and alternate channels | A 302/307 to a different origin is a new destination re-evaluated at our fetch wrapper (`redirect: "manual"`), because the upstream runtime follows MCP redirects unreviewed (`[O10]`) and the module cannot be patched (`[D3]`); every alternate channel is enumerated with a declared disposition — mediated, refused, or declared unmediated (`[L18]`, `[L19]`, `IT-MED-08`, `IT-MED-09`) |
| Delegation token | `[P6]` is **approved conditional on the restored Phase 0 viability spike (T-009, browser and Cloudflare backend verification both required)**; the new dependency `@biscuit-auth/biscuit-wasm` is **authorised by the owner** under `[D5]`/`[CONST §3]` and **not installed yet** — installation happens when the spike task runs: Biscuit is prioritized **if** the spike passes; otherwise the fallback is the minimal Ed25519 statement chain (T-013, S-m) documented as a construction, and the owner revisits `[P6]`; macaroons rejected (symmetric root shared with the verifier), UCAN at rc with a mandatory reachable revocation store, SD-JWT/ZCAP-LD/GNAP/JWT chains rejected with reasons (6.4.13) |
| Information flow through the model | `[P7]` **approved**: labelled values never enter the model context; the model sees opaque references and the runtime substitutes at the render sink after a policy check; model output inherits the join of its context label; the provider is a declared recipient; we claim explicit secrecy and non-interference at declared sinks only, not implicit-flow freedom or control-flow integrity (`[L7]`, `[L13]`) |
| Cost, abuse and the inference proxy | `[P2]` **approved**: publisher-funded inference, **no API key in the client, ever**, the provider key an encrypted binding readable only on `context.env` in a Cloudflare Function; the abuse-control stack is mandatory — signed short-lived session token on page load, hard caps (400 output / 16,000 input tokens, 8 turns, 6 tool calls per session), per-IP counter, **atomic global daily counter checked before every provider call** (D1; KV cannot do it, `[O12]`), kill switch, provider-side prepaid budget (`NFR-11`), and the **atomic, pre-call, fail-closed, cost-aware budget gate** of `NFR-13`/`INV-27`: the check and the reservation are one atomic operation before the provider call, an unreadable or unwritable counter refuses the call, and the reservation is the worst-case cost of the request, released or reconciled against reported usage. The D1 binding is `[D7]`: a storage binding of the existing single backend, scoped exclusively to consumption control, budget enforcement and abuse prevention, holding counters and the reservation ledger only — **never personal data, authorizations, credentials or conversations** — and it does **not** authorize the `REV-09` arm (i) replay store, which stays out of P0. **The model and budget numbers are `[P9]`, proposed and not approved**: `claude-haiku-5-5` primary at $0.10 in / $0.50 out per million tokens, `openai/gpt-6-luna` fallback at the same list price, $10 hard cap for the judging week, $2/day, $25 for the whole project — arithmetic on list prices, **no measurement exists**. Free-plan limits stated as they are: one WAF rate-limit rule with a 10 s window, counter lag of a few seconds, per data centre; Durable Objects and a strict cross-location limiter need a Worker and/or the paid plan; Turnstile has a free plan (`[L22]`, `[L23]`) |
| Receipts and signing | `mediate()` is synchronous and deterministic; signing is asynchronous and never blocks or alters the decision; a signing failure leaves the decision enforced and the record marked unsigned; a peer-verifiable authorization fails closed instead; receipts never commit to a low-entropy value and never claim the decision was correct (`RCP-01`…`RCP-05`, `[L10]`) |
| Cryptography | Standard Ed25519 only; canonical serialisation; independent verification in browser and backend; signature ≠ correct decision (`[L10]`); key pinning is trust-on-first-use (`[L14]`); the fallback question is `[P3]` |
| Why not just a field allowlist | A field allowlist has no propagation, no attenuation, no revocation and no provenance; the differential arm demonstrates the difference (`scripts/benchmark.mjs`) **compared in comparable configurations against the strongest baseline the runtime supports, never a crippled one** — result to be reported, not assumed |
| Budgets | The runtime hardcodes 4 remote calls, 1 per peer, 90 s, depth 5, concurrency 4; the scenario is designed to fit, and the trace proves the count (`NFR-01`) |
| Testing and evidence | Guarantee-to-test matrix (6.6.4, 6.8.3); property tests for label algebra and attenuation; adversarial peer and model tests; results reported as measured, never extrapolated |
| Limits | `[L1]`–`[L23]` stated plainly; a limit is not presented as a solved problem; a `[G#]` that is not demonstrated is spoken of as declared, never as achieved |
| Prior art and originality | CaMeL, Fides, Prompt Flow Integrity, AgentSpec, IsolateGPT/IsolateArmor, SPIDES, DelegateGuard as research prior art; same-hackathon entries as prior art on consent UX, receipts, static analysis and per-field allowlists; the white space is the combination (6.4.9) |
| Scalability and future work | The core is framework-agnostic and offline-attenuable, so it can move to any conforming implementation; a second scenario (`T-203`) is the only generalisation proof currently planned; SDK publication is deliberately out of scope until after the hackathon (`[D1]`) |
| Known gaps | The runtime's `write` confirmation gap closed by replacing `onActionConfirm` (`[RT SKILL §8]`, SEC-12); the runtime's missing-hook default is allow (`[O3]`); the MCP redirects-followed-without-review gap (`[O10]`) defended at our fetch wrapper rather than in the module (`[L18]`); upstream issues #32, #63, PR #175, PR #154; the declared unmediated channels (`[L19]`); no durable replay store, so only idempotent-by-construction writes (`[L21]`); the session certificate authenticates a key, not a person and confers no permission (`[L20]`, `CRY-10`/`INV-26`); abuse control of the inference proxy is application-level on a free plan (`[L22]`); the Free-plan quota and 10 ms CPU limit of a Pages Function ([L23]); no official validator yet and no guarantee it will exist (R10); the traceability gaps listed in 6.8.8 |

### 6.13.3 Rehearsal and evidence

- Run the exact two-minute path against the live origins on the submission day and once more
  during the judging window; record both runs (`S14`).
- Every number spoken in the video must be either a constraint quoted from a source (budget
  limits, budget hours) or a measurement from a recorded run of the delivered version. Nothing
  is estimated on camera.
- If a declared guarantee has no passing negative test by the freeze, it is removed from the
  video and the submission text and recorded as a gap in the closure record
  (`[CONST §4]`, "closed with gaps").
