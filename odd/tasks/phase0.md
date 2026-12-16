# Phase 0 — Conformance, feasibility proof, threat model and contracts

Source: plan.md T-000…T-009 (15.5 h), gates G0/G1 and 6.4.11–6.4.12; constitution.md v1.1 binds every slice; `[P1]`/`[P2]`/`[P4]`/`[P6]`/`[P8]`/`[D3]`/`[D5]` are the standing approved decisions.
Every artefact produced here is English; evidence is the observed run, not a claim.

## Specs

**S1 — T-000 spec baseline and vendor copy.** "Pin the spec baseline and vendor the official
scripts and runtime into `vendor/`, recording the commit." Acceptance: "Node 22+ runs both
scripts; the pinned commit and its blob URL form are recorded in `docs/spec-baseline.md`;
every `[SPEC §…]` citation in the plan is resolved against `fd872b92` or declared as still
unnumbered". Simplification S-y: "the vendor copy keeps only the runtime bundle and the two
conformance scripts it runs" and "drops `serve_site.mjs` from the vendor copy". The spec text
itself is not vendored.

**S2 — T-001 three-origin static skeleton.** "Three-origin static skeleton: manifest,
`<network>.network.json`, `links.json`, runtime copied per site into `<site>/runtime/`".
Acceptance: "CON-01…CON-04, CON-11 checks pass locally; `links.json` version 1 resolves;
origins distinct (all three)".

**S3 — T-002 conformance harness `scripts/conformance.mjs`.** "`build_network.mjs --check`,
`check_partner.mjs`, `validateNetwork()` smoke and the unknown-key tolerance check."
Acceptance: "Command exits non-zero on a deliberately broken manifest (self-test); CON-06 is
proven live in T-007/T-050". S-u drops the local manifest/CORS/HTTPS probe from this harness.

**S4 — T-003 Ed25519 WebCrypto compatibility test for `[P3]`.** "probe WebCrypto Ed25519 in
the target browsers and record the **support floor** already noted (`[L9]`, one primary
browser, `[L17]`/S-j). A standard fallback implementation is added **only if** this test
shows it is required." Acceptance: "Evidence recorded; `[P3]`'s condition is either satisfied
(native WebCrypto suffices, no fallback added) or the fallback is requested from the owner
with its size, cost and licence; nothing is installed without that authorisation".

**S5 — T-004 mediation proof of concept (gate G0) on the unmodified runtime.** The five probes
P-1…P-5 of 6.4.11. Acceptance: "A runnable PoC plus a recorded result table for P-1…P-5 and
an empty checksum diff over the runtime module tree"; "All five probes pass with **zero edits
to the original runtime modules**, or the 6.4.12 ladder is invoked and `[D3]` is reopened
with the owner (`[H1]`–`[H3]` resolved)". Probes verbatim (6.4.11):
- P-1 request — "`engine.resolveRemote`, `engine.resolveMcp` wrapped to deny before any fetch" — "A refused destination produces **zero** fetches in the network log; the decision is taken before the request exists".
- P-2 response — "`engine.registry.set` (or `Session.invoke`) to observe and filter a peer's returned `sly_data`" — "A labelled field returned by a peer is filtered before it reaches agent context".
- P-3 action — "`engine.onActionConfirm` replaced to force confirmation for `effect === "write"`" — "A `write` action cannot execute without the confirmation card".
- P-4 consent and budget — "`engine.onConsent` replaced returning `"decline"`" — "The turn declines **and** the remote budget is released"; "an unset hook is also shown to default to allow".
- P-5 LLM — "`engine.top.llm` wrapped and `window.fetch` wrapped" — "The outgoing prompt is observable and can be refused; the SSE path still works because the wrapper returns a readable `Response` body".

**S6 — Gates and fallback ladder.** "No core implementation task may start until `G0`
passes." G1: "the threat model, `[G#]`/`[L#]`, `INV-1…27` and the core contracts exist as
documents and types, and no core implementation starts before them". Ladder 6.4.12: (a)
re-probe another reachable surface; (b) additive shim at the same path — "**requires the
owner's explicit authorisation and a recorded decision**"; (c) cohort-boundary only; (d)
declarative-only plus hooks. If (a) fails the owner revises `[D3]`; T-005, T-006, T-007, T-003
and T-009 may continue while that decision is pending.

**S7 — T-005 `docs/threat-model.md`.** "Formalise the threat model: actors, assets, trust
boundaries, attack surfaces, guarantees `[G#]`, limits `[L#]`". Acceptance: "Every `[G#]`
names its backing requirements and a planned test; every `[L#]` is stated next to the claim
it bounds"; every `[G#]` is marked not yet demonstrated.

**S8 — T-006 `docs/contracts.md` plus contract types in `core/`.** "`Label`, `Capability`,
`PolicyDecision`, `MediationRequest`, `MediationResult`, `Receipt`, `BudgetGate`,
`KeyLifecycle`, including `INV-26` on `CRY-10` and `INV-27` on the atomic, fail-closed,
cost-aware budget gate `NFR-13`" — "with no implementation yet".

**S9 — T-007 early public deployment proof.** "deploy one origin publicly and prove CORS and
HTTPS early, not in the last week". Acceptance: "`CT-MAN-01` and `CT-SEC-01` probes pass on
the live origin; host choice `[P1]` exercised with the owner".

**S10 — T-008 confirm the model and the cost caps.** "record the model choice, the cap values
and the key-custody path". Acceptance: "The provider mode, key custody and cap values
recorded; the `[P9]` package ready for the owner"; "`[P9]` is not treated as approved
anywhere (`NFR-11`)".

**S11 — T-009 delegation-token viability spike for `[P6]`, on both sides of the boundary.**
"with `@biscuit-auth/biscuit-wasm`, check the browser bundle size, WebAssembly instantiation
in a browser, and verification inside the Cloudflare Worker/Pages Function; record the licence
and the `[D5]` authorisation record". "The dependency is installed only inside this task
under the recorded authorisation (`[D5]`, R22)"; "**browser and Cloudflare backend** both
required". If the spike fails the fallback is the minimal Ed25519-signed statement chain
(T-013, S-m) and the owner revisits `[P6]`.

## Tasks

T1 | plan T-000 — pin the spec baseline, vendor runtime + two conformance scripts, write `docs/spec-baseline.md` | S1 | inline | commit: 2f3174faaa4b |
T2 | plan T-001 — three-origin static skeleton (manifest, network JSON, links.json, per-site runtime) | S2 | inline | commit: 8f71c9e26c29 |
T3 | plan T-002 — `scripts/conformance.mjs` offline harness with broken-manifest self-test | S3 | inline | commit: 6e6f8c04356a |
T4 | plan T-003 — Ed25519 WebCrypto browser compatibility evidence record | S4 | inline | commit: 20f361b344e7 |
T5 | plan T-004 — mediation PoC P-1…P-5 on unmodified runtime, checksum diff + result table (gate G0) | S5, S6 | inline | commit: A  docs/evid |
T6 | plan T-005 — `docs/threat-model.md` with `[G#]`, `[L#]` and planned tests | S7 | inline | commit: e8765be7d2db |
T7 | plan T-006 — `docs/contracts.md` + `core/` contract types, no implementation | S8 | inline | commit: 6ee4e0c72fec |
T8 | plan T-007 — public origin deployed with HTTPS + CORS proven (`CT-MAN-01`, `CT-SEC-01`); needs the owner for the Cloudflare account | S9 | inline + owner | commit: fa0885050f1b |
T9 | plan T-008 — confirm provider mode, key custody and cap values with the owner; record decision | S10 | inline + owner | commit: eabcad1dd768 |
T10 | plan T-009 — Biscuit (`@biscuit-auth/biscuit-wasm`) browser + Function spike, licence/authorisation record, verdict | S11 | inline + owner | commit: 85fae35d2a55 |

## Log

L1 (user, 2026-12-16): "Podemos empezar con la Fase 0?"
L2 (owner decisions inherited, recorded in plan.md): plan direction approved "condicionada a los resultados de la fase 0"; `[P1]` three Cloudflare Pages projects + single Cloudflare Functions MCP backend; `[P2]` publisher-funded inference, no key in the client, key only on `context.env`; `[P4]` baseline `fd872b92`; `[P6]` Biscuit conditional on T-009, `@biscuit-auth/biscuit-wasm` "AUTHORISED BY THE OWNER AND NOT INSTALLED YET"; `[P8]` session certificate conditional on `CRY-10`; `[P9]` proposed only (not approved); `[D3]` wrap-not-fork conditional on T-004; `[D5]` pnpm, every new dependency needs owner authorisation.
L3 (evidence, 2026-12-16): Phase 0 reconnaissance via gentle-ai-explore: task table plan.md:1534-1553, gates 1516-1528, ladder 6.4.12 (plan.md:950-968), spec baseline plan.md:278-300, S-y plan.md:1755, constitution §1/§3/§4 (constitution.md:17-47, 159-181, 184-225), deadline 2027-01-11 17:00 CET (hackathon.md:12). Upstream sources: github.com/cognizant-ai-labs/agentic-web; devpost.com/rules returned 403 in earlier research (memory obs 1067) — binding rules text is unverified.
L8 (discovery, 2026-12-16): `build_network.mjs` reads `../templates/bridge/action-bridge.html` to write the action bridge of any manifest with an `actions` block; without it the official build fails (observed on the PoC fixture). One template is therefore vendored at `vendor/templates/bridge/action-bridge.html` (sha256 recorded in docs/spec-baseline.md); S-y still drops serve_site.mjs and the rest of templates/.
L9 (evidence, 2026-12-16): T-004 done — commit A  docs/evid: scripts/poc-mediation.mjs + tests/poc/fixtures/{site,peer} + docs/evidence/T-004-mediation-poc.md. Chrome 159 headless: 23/23 checks PASS, exit 0, checksumDiff [] over vendor/runtime and both fixture runtime copies. P-1 remote+MCP pre-deny zero fetches PASS; P-2 registry.set filters peer sly_data (baseline both keys, wrapped secret_score dropped, accepted [public_tag]) PASS; P-3 as specified (engine.onActionConfirm) FAILS to stop write (runner.js:469-471 skips it for effect write; gap observed) -> 6.4.12 ladder (a) engine.actions.execute wrapper PASS (declined blocks write, approved runs); P-4 onConsent decline + budget released (2nd consent asked, same peer fetched), unset hook defaults allow PASS; P-5 engine.top.llm + window.fetch observe prompt, refusal zero fetches, SSE answer intact PASS. [H1] [H3] upheld; [H2] upheld for responses, write confirmation needs the actions surface (ladder a) — [D3] unchanged, G0 passes.

L10 (evidence, 2026-12-16): T-005 done — commit e8765be7d2db: docs/threat-model.md formalises actors, assets, trust boundaries, attack surfaces, [G1]..[G9] each with backing requirements + planned positive/negative tests + limits stated next to the claim, all marked NOT YET DEMONSTRATED, and the [L1]..[L23] table with the claim each bounds; T-003/T-004 evidence recorded as feasibility only, T-043 revisits.

L11 (evidence, 2026-12-16): T-006 done — commit 6ee4e0c: docs/contracts.md freezes the contracts and INV-1..INV-27 (verbatim from plan §6.4.5) with the requirement behind each and notes bound to them; core/contracts.js holds JSDoc typedefs + frozen DECISIONS / CONTRACT_INVARIANTS / INVARIANTS only (no implementation); node --check and import smoke OK. Gate G1 satisfied: threat model + contracts precede any core implementation. Remaining Phase 0: T-007, T-008, T-009 — all need the owner (Cloudflare account/access, confirmation of [P9] model/custody/caps, and the Function for the Biscuit spike).

L12 (owner decision, 2026-12-16): T-008 done — commit eabcad1: docs/decisions.md records D-T008-1 ([P9] approved option (a): publisher-funded inference via OpenCode Go gateway at https://opencode.ai/inference/go/openai/v1 (OpenAI Chat Completions), primary claude-haiku-5-5, fallback openai/gpt-6-luna, list price $0.10/M in $0.50/M out as the worst-case reservation basis, caps $10 judging week / $2 day / $25 project; key as Cloudflare Pages secret read only from context.env; proxy adds x-opencode-session; provider-side backstop = Go monthly limits) and D-T008-2 (wrangler path authorised, token in session env, npx wrangler allowed). scripts/live-probes.mjs added for CT-MAN-01/CT-SEC-01. T-007 still waits for CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID in the environment (checked: none set yet).

L13 (evidence, 2026-12-16): T-007 done — `docs/evidence/T-007-live-probes.md`. Cloudflare Pages project `agent-sovereignty-origin-a` (account bbc9d0d0fbc1247fd3e3f4aa27c60834, free plan, production branch main) deployed from `scenario/origin-a` (49 files) with `npx wrangler` 4.174.0; origin https://agent-sovereignty-origin-a.pages.dev, deployment 97af0478. `pages project create` needed `--force` once: wrangler delegates new Pages projects to Workers and the delegated create failed with "Could not detect a directory containing static files"; deploy ran without --force. First probe run FAILED 10/11: the mixed-content check scanned every http(s) URL in the manifest text and flagged the declared localhost development peers (`allowed_peers`); `scripts/live-probes.mjs` now classifies URLs from the parsed manifest, reports loopback peers on an INFO line and still fails any other http:// artifact URL (check ids and pass/fail semantics unchanged). Second run OK 11/11, exit 0: HTTPS, 200 and `Access-Control-Allow-Origin: *` on agent-manifest.json, links.json, runtime/index.js, sovereign_wallet.network.json and /; validateNetwork() errors=0; links.json version 1. No `_headers` file was needed. [P1] host choice exercised with the owner. Remaining Phase 0: T-009. T-007 registers one origin only; origin-b/origin-c, distinctness of the three origins and the real partner URLs in allowed_peers/links.json stay with T-050.

L14 (evidence, 2026-12-16): T-009 done — `docs/evidence/T-009-biscuit-spike.md`. Owner go-ahead to proceed with T-009 in this session ("Dale"); `[D5]`/`[CONST §3]`/`[P6]` authorisation recorded, licence Apache-2.0, `@biscuit-auth/biscuit-wasm` 0.6.0 installed with `pnpm add` (package.json, pnpm-lock.yaml, pnpm-workspace.yaml with `nodeLinker: hoisted` because wrangler's esbuild cannot read the default pnpm junction on this drive); no other dependency installed. Bundle size measured: wasm 2,353,828 B raw / 859,221 B gzip, runtime payload 2,457,292 B raw / 870,579 B gzip. Browser: `scripts/biscuit-probe.mjs` + `tests/browser/biscuit-probe.html`, Chrome 159 headless 8/8 and Firefox 162 headless 8/8 (instantiate 9.5 ms / 28 ms, mint, attenuate offline, allow read, deny write, deny without policy, reject other root, accept own root); the package entry needs a bundler, so the runner serves a generated loader that instantiates the published wasm with the published glue. Function: `functions/api/biscuit-verify.js` on throwaway Pages project `agent-sovereignty-t009-spike` (origin-a kept as T-007 left it), `scripts/biscuit-function-probe.mjs` 6/6, exit 0 — allow read, deny write, reject wrong root and malformed token, 400 on unknown operation. CPU: `performance.now()` frozen in Workers; `repeat` benchmark shows 200 verifications in one invocation within the Free plan 10 ms limit, well under 0.05 ms each, `[H8]` supported for the verify-one-signature share. Caveats recorded: published entry crashes under the Pages Functions bundler (`wasm2.__wbindgen_start is not a function`) and `WebAssembly.instantiate(Module, imports)` resolves to the Instance in Workers; `PublicKey.fromString` wants bare hex. Verdict PASS; S-x owner confirmation was pending at L14.

L15 (owner decision, 2026-12-16): S-x resolved — owner chose option A, **T-013 adopts Biscuit** (`docs/decisions.md` D-T009-2): the delegation tokens use `@biscuit-auth/biscuit-wasm` 0.6.0 and the S-m session certificate reuses that format; the Ed25519 statement chain stays the documented fallback only. Owner accepted the measured costs: 859,221 B gzip browser wasm (runtime payload 870,579 B gzip), the hand-written loader on both sides, and the Function bundle on the Free plan. Standing constraints recorded: no dual token-format adapter in P0 (S-x); a bundler is a new dependency and still needs its own `[D5]` authorisation, so the hand loader is the authorised path until then; the `[P7]` backend pins the root public key instead of reading it from the request; `CRY-10`/`INV-26` and `PT-ATT-01…03` apply to Biscuit unchanged. Phase 0 (T-000…T-009) is complete.
