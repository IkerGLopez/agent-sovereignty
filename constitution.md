---
constitution: v1.1
project: Agent Sovereignty
amended: 2026-12-15
---

# Agent Sovereignty Constitution

This document governs the Agent Sovereignty project. It records principles and technical
constraints approved by a human. It is **not** proof that the code satisfies them: a rule
written here has been ratified, not implemented. It is the rule, not the certificate.

Nothing in this document grants authority to any tool, agent, model or harness — including
the author acting as an agent. Each tool keeps its own consent model and its own rules, and
they are respected as they are.

## 1. Purpose and Scope

**What it is.** Agent Sovereignty is a decentralized security infrastructure that lets a user
keep control over their data and their authorizations when agents owned by different web
origins cooperate to complete a task. Its differential contribution is granular, transitive
permission management and control over how information propagates between agents. The
deliverable is a publicly hosted, conforming Open Agentic Web site: three independent origins
that compose under deterministic policy enforcement, an interface through which a person can
inspect data flows, delegations, security decisions and policy-violation attempts, and a
security core built as an independent library with the web integration confined to adapters.

**What it is not.** It is not a firewall for agents and not a prompt-injection detector; it
does not claim to make a model immune to untrusted text. It is not a hosted authorization
service, a user account system, or a collection of consent dialogs — and a consent receipt is
not a security guarantee. The core is not a demo feature: it must be testable and meaningful
with no page around it.

**Explicitly out of scope.** Publishing and distributing the core as a public SDK is deferred
until conformance, the core, the vertical scenario and the reproducible security checks exist;
`npm publish`, package-registry infrastructure and premature API generalization stay out of
scope until then. Also out of scope: any backend other than the single MCP peer, an
authorization server, mobile applications, and cryptographic mechanisms whose enforcement value
depends on a party we do not control.

The single backend owns one durable storage binding, and its scope is bounded: it serves
consumption control, budget enforcement and abuse prevention only. It never stores personal
data, authorizations, credentials or conversations, and it is not extended to any other
function without an amendment.

**Deadline.** Submission closes 2027-01-11 at 17:00 CET, against roughly 70-90 effective hours.
A marked simplification is acceptable; an undeclared one is not.

## 2. Core Principles

### I. Specification conformance before feature ambition

The published site conforms to the Open Agentic Web profile before any security feature is
added on top of it. Conformance is checked with the official scripts and with our own checks,
and a security feature that breaks the manifest, the network artifact, the CORS contract or the
observable behaviour of a turn does not ship. The rejected alternative is building an
impressive policy engine on top of a site that would fail the pass/fail gate.

> **Why:** Stage 1 of this competition is a binary conformance check; a site that does not pass
> it is not scored at all, however sophisticated the rest is.

### II. The core does not know the demo

The security core is an independent, modular, testable library that takes no dependency on the
demonstration scenario, its data, its pages or its vocabulary. Open Agentic Web integration
lives in adapters that the core never imports. The rejected alternative is starting from the
scenario and letting its shape seep into the core's types, then calling the result a library.

> **Why:** the guarantees are worth only what an independent test can show. Coupling the core to
> the demo makes the reproducible security checks circular and the differential contribution
> unverifiable.

### III. Deterministic enforcement, never model self-report

Every security decision is taken by deterministic code from declared policy and observed data.
The model proposes; the runtime decides. No policy is enforced by asking a model to comply, and
no decision depends on a model reporting honestly. The rejected alternative is a prompt-level
instruction, an LLM classifier, or trusting a peer's self-description.

> **Why:** a guarantee that depends on model behaviour is not a guarantee, and the owner
> explicitly refuses to build another prompt-injection detector.

### IV. Authority only attenuates

A delegation narrows authority; it never widens it. A recipient cannot obtain a permission wider
than the one it was granted, and no composition across origins restores authority that an
earlier hop removed. Deny by default: an allow rule names what may pass, never what must be
blocked. The rejected alternative is allow-by-default with a denylist, or trusting a peer to
honour a rule it was merely told about.

> **Why:** transitive permission management is the differential contribution of this project.
> If authority is amplifiable across a hop, the whole claim collapses.

### V. Fail-closed complete mediation

Every protected operation passes through an effective security control point, and no alternate
route inside the controlled perimeter skips policy evaluation. The MCP backend validates
authorizations independently instead of trusting the checks a client already performed. When a
policy cannot be evaluated, required information is missing, an authorization is invalid, or
the security check itself errors, the protected operation is refused by default. The rejected
alternative is treating an error, an unknown, or an unparsable rule as permission.

> **Why:** a control that can be bypassed is not a control, and a security mechanism whose
> failure becomes an implicit authorization turns every bug into a breach.

### VI. Observability is never a disclosure channel

Logs, traces, signed receipts, error messages, telemetry and visualizations are subject to the
same policy as the flows they describe. None of them becomes an alternate channel for disclosing
protected information: a labelled value that may not cross a boundary does not appear in a log
line, a trace entry, an error string, a receipt field or a rendered view. This guarantee is
backed by automated tests like every other declared guarantee. The rejected alternative is
treating observability as a trusted side channel exempt from the policy it is supposed to record.

> **Why:** an audit trail that records the value it was protecting leaks exactly what the policy
> refused to release, and an error message is the most common place for a secret to escape.

### VII. Cryptographic correctness

Only standard cryptographic primitives and standard implementations are used; no in-house
cryptographic algorithm is ever written. A signed artifact must be verifiable independently,
both in the browser and in the MCP backend. The authenticity and integrity of a signed receipt
are distinct from the correctness of the decision the receipt documents: a valid signature
proves who said what, never that what was said is right. The rejected alternative is a
hand-rolled token scheme, or presenting a signature as a substitute for correct policy
evaluation.

> **Why:** unverified cryptography fails silently and confidently, and a signature read as proof
> of correctness would launder a wrong decision into an authoritative-looking one.

### VIII. Explicit threat model, and evidence for every guarantee it declares

An explicit threat model names the actors, assets, trust boundaries, attack surfaces, guarantees
and limitations. Coverage is measured against the guarantees that model declares, not against
lines of code: every declared guarantee is backed by automated positive and negative tests. What
the system cannot guarantee is stated as plainly as what it can — the later behaviour of an
untrusted external recipient once it has received information in cleartext, and any
communication channel outside the mediation perimeter. No security property appears in the
README, the submission text or the demo without a reproducible check that demonstrates it, and
the limits travel next to the claim. The rejected alternative is a passing test suite that
proves nothing about the promise being made, or an honest limitation quietly presented as a
solved problem.

> **Why:** the credibility of a security project is its honesty about its own boundary, and an
> untested guarantee is a marketing claim wearing a technical word.

### IX. Changes are isolated and integrated only by the human

Every coherent change — feature, fix, documentation or amendment — is made on a dedicated branch
created from current `main`. Nothing is written or committed directly to `main`. The diff and
its test evidence are presented for review, and the change is merged only after the owner's
explicit approval of that branch and that version. A material change invalidates a prior
approval. Commit, push and publication each need their own authorization; a merge approval never
authorizes a push. Branches are never deleted without authorization.

> **Why:** isolating changes keeps the integration branch stable and makes human review
> meaningful; the owner declared this workflow before any work started.

## 3. Technical Constraints (Observed, Not Mandated)

The following describes what is available today. It is observed, not a mandate to add
infrastructure or to preserve every choice forever.

- Node.js v22.23.1 is installed; the official reference runtime requires Node.js 22 or newer.
- pnpm 12.21.0, npm 10.9.8, Git 2.43.0 and Python 3.12.3 are installed on the development machine.
- The repository is local and has no remote; `main` is the integration branch.
- The Open Agentic Web reference runtime (`skills/agentify-website/runtime/`, Apache-2.0) is
  copied per site, and our layer is added on top of it rather than forking it.
- Its per-turn budgets are hardcoded: 4 remote calls, 1 call per peer, 24 agent calls, 90
  seconds, depth 5, concurrency 4. Wrapping does not change this; the demo must fit.
- Standard cryptographic implementations are permitted on both sides of the boundary: in the
  browser, through WebCrypto or another standard implementation where WebCrypto lacks a required
  primitive, and in the MCP backend. WebCrypto is a browser API, not a cryptographic primitive;
  the primitives and implementations chosen are recorded in the plan.
- Ed25519 support in WebCrypto is not universal across browsers; the fallback decision is
  recorded in the plan.
- Authorized package manager: pnpm. Anything that adds a dependency requires the owner's explicit
  authorization first.
- The deployment target is Cloudflare: Cloudflare Pages serves the three origins, one project
  per origin, and Cloudflare Functions serves the single MCP backend, which also holds the
  provider credential as an encrypted secret and the bounded consumption-control storage
  binding described in §1.

## 4. Development Workflow and Acceptance

**Precedence.** A numbered ladder resolving disagreement:

1. Platform safety.
2. The mandatory rules of this constitution. A point instruction from the owner that contradicts
   one of these rules opens an explicit review or amendment of that rule; it is never executed
   as a silent exception.
3. The rest of the project's instructions — the plan, the conventions, the skills — which say
   how work is done and change often.
4. Recommendations, which override nothing.

**Reading protocol.** Before planning, the agent reads this document and reports one of three
states: `read`, `not_available` (do not guess; show the gap), `conflict` (stop and name the
rule). A conflict is resolved by changing the work or by amending the constitution — never by
proceeding because the work made sense.

**Delegation and acceptance.** Execution may be delegated; product judgement and acceptance may
not. The human keeps the final decision. Local adjustments inside an agreed scope are
permitted; architectural changes, dependency changes and independent improvements are proposed
first. A plan is not permission to publish.

**Evidence.** Acceptance rests on evidence proportional to the claim and the risk: observed
behaviour in a real browser, failing-then-passing checks, and reproducible benchmark output.
Each record states what was checked, on which candidate and in which environment, and what
remains unverified. Security coverage is measured against declared guarantees, not against lines
of code. These can never go without tests:

- the whole security core, without exception;
- the Open Agentic Web adapters;
- independent authorization validation in the MCP backend;
- the critical security flows of the vertical scenario, through end-to-end tests.

Invariant tests and property-based testing are used where they are appropriate — in particular
for the label algebra and for permission attenuation. Purely visual elements are not required to
have exhaustive coverage.

**Closure.** Two outcomes, never confused: *implemented and verified* — scope met, checks run,
human accepted the evidence — and *closed with gaps*, where work stops and the remaining defects
are recorded as such. A closure that hides a gap behind a plausible result is a violation, not a
shortcut.

## 5. Governance

- Only the project's human author, the owner, ratifies this document. Agents and tools never
  ratify it.
- An amendment is its own change: a dedicated branch and commit with its own rationale, never
  inside a feature commit and never a side effect of another task.
- An owner instruction that contradicts a rule is the beginning of an amendment, not an exception
  to it.
- An agent that finds a rule inconvenient reports it; it does not edit it.
- Rules are retired explicitly, never ignored, and every rule keeps its reason so a later reader
  can judge whether it still holds.

**Version**: v1.1 | **Ratified**: 2026-12-15 | **Last Amended**: 2026-12-15
**Amendments**: v1.1 — records the chosen deployment platform and the bounded storage binding of
  the single backend.

## 6. Where Things Live

- Working conventions, commands, layout and code style: the conventions file, once it exists.
- Scope, sequencing, open work and per-principle status: `plan.md`.
- Threat model, declared guarantees and their limits: the design and the specifications.
- Schemas, semantics, formats and UI design: the design and the specifications.
- Reproduction steps for a stranger: `README.md`.
- Secrets contract: `.env.example` or its equivalent, if the project has one.
- External dependencies: links to their own documentation.
