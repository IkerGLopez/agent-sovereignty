# Phase 2 declared debts — web-neutral attenuation core and the missing threat-model limits

Opened 2026-12-17. Branch: `feat/phase2-debts`. Scope: close the Phase 2 declared debts recorded in
`odd/tasks/phase2.md` L4/L6/L8 that are closable without Phase 3 work — the browser/Workers loader of
`core/attenuation` (with its `node:crypto`/`Buffer` dependency and the certificate's dependence on the Node
entry) and the limits that exist only in `docs/evidence/` instead of `docs/threat-model.md`. Every artefact is
English; evidence is the observed run.

## Specs

**S1 — web-neutral `core/attenuation`.** The user accepted the recommendation of the previous turn: the debt
question "Lo que quedó como deuda declarada en Fase 2 se puede cerrar ahora?" was answered with "cerrar ahora
el loader browser/Workers + node:crypto (que además desbloquea el certificado y es prerrequisito real de
T-032/T-033/T-035)". Acceptance: no file reachable from `core/attenuation/index.js`, `core/attenuation/biscuit-core.js`,
`adapters/delegation/index.js` or `adapters/key-lifecycle/certificate.js` uses a Node-only API (`node:*`
specifier, `Buffer`, `process`, `require`); the wasm bytes are supplied by the caller and only the Node entry
`core/attenuation/biscuit.js` reads the installed `.wasm` with `node:fs`; every public export of
`core/attenuation/index.js` keeps its signature and its output for existing inputs; `revocationDigest` and the
chain digests still equal Node `sha256`; one wasm instance per process is enforced by the factory.

**S2 — the missing declared limits in `docs/threat-model.md`.** Acceptance: the T-027 limits (per-install
snapshot, 512-entry exact-match revocation bound, the storage guard's own install-time policy snapshot) and
the T-028 limit (the storage guard wraps the objects it is handed) are stated in `docs/threat-model.md` in the
form the existing limits there use, with the wording the evidence records.

**S3 — no Phase 3 here.** "Pero no arranques aquí, en ningún caso, con Fase 3; esto lo haremos en una sesión
nueva." No `odd/tasks/phase3.md`, no task row for T-030/T-032/T-033/T-035/T-043, no change under `scenario/`
or `functions/`.

## Tasks

| ID | Task | Spec | Route | Commit |
| --- | --- | --- | --- | --- |
| T1 | `core/attenuation` web-neutral: `digest.js` (sha256/base64url/utf8), `biscuit-core.js` factory + binding, Node entry on the factory, `index.js` off `node:crypto` and `Buffer`, certificate off the Node entry, stale Node-only LIMITS lines updated; tests RED then GREEN | S1 | inline | commit: ff0767e |
| T2 | `docs/threat-model.md` gains the T-027 and T-028 limits recorded so far only in `docs/evidence/`; closure entry in `odd/tasks/phase2.md` Log | S2 | inline | commit: c60e25d |
| T3 | native review correction R2-001: claim the single wasm binding before the first await (one state variable with a `BINDING` sentinel, release on throw); concurrent-bind test | S1 | inline | commit: a086e53 |

## Log

L1 (user, 2026-12-17): "Lo que quedó como deuda declarada en Fase 2 se puede cerrar ahora?"
L2 (user, 2026-12-17): "Dale, seguimos tu recomendación. Pero no arranques aquí, en ningún caso, con Fase 3; esto lo haremos en una sesión nueva."
L3 (parent, 2026-12-17): the working tree carried 50 files of pure line-ending noise against `HEAD` (`git diff --ignore-cr-at-eol` empty); restored with `git restore .` before any edit. Branch `feat/phase2-debts` created from `main` at 2480ba2.
L4 (evidence, 2026-12-17): T1 committed ff0767e — 486 authored lines in one work-unit commit; the slice boundary is this commit alone (its Risk names high-risk item 3, so it stands alone). RED before implementation: `node --test tests/unit/attenuation-web.test.mjs tests/unit/attenuation-digest.test.mjs` 2 pass / 3 fail (exit 1): the structural scan tripped on `node:crypto`/`node:fs` and `core/attenuation/biscuit-core.js` did not exist. GREEN after: 5/5 pass, exit 0. Full suite `node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs` exit 0, 187/187. `node scripts/conformance.mjs` exit 0, 42/42. `git status --short -- vendor/runtime scenario functions` empty. Differential check against a `git archive HEAD` (2480ba2) copy in a mktemp dir: 25 deterministic output lines identical (verifyChain claims, permittedSet, capabilityId, revocationDigest incl. a multibyte input, attenuate + claims, widening refusal, malformed inputs, status active/revoked, and 12 fixed base64url decoder inputs incl. `=`-padded and non-canonical forms); Ed25519 signature bytes are randomized by the library and were excluded from the comparison (a first draft that compared raw tokens and a token-derived truncated string differed for exactly those two reasons).
L5 (evidence, 2026-12-17): T2 committed c60e25d — `docs/threat-model.md` §8 gains the subsection "Declared limits recorded in evidence, not numbered in plan.md §6.6.3" right after the `[L#]` table, no `[L#]` invented: the T-027 limits (snapshot per install, 512-entry exact-match revocation bound on the five request fields, the storage guard's own install-time policy snapshot with MED-07 asserted on the mediation surfaces) and the T-028 limit (the storage guard wraps the objects it is handed). Observed structural check: `grep -n -E "per install|512 entries|install-time policy snapshot|storage guard wraps" docs/threat-model.md` -> lines 240, 242, 244, 248. New evidence record `docs/evidence/phase2-debts.md`; closure entry appended as L11 in `odd/tasks/phase2.md` (earlier lines unchanged). No `odd/tasks/phase3.md`, no task row for T-030/T-032/T-033/T-035/T-043, nothing touched under `scenario/`, `functions/` or any code file.
L6 (evidence, 2026-12-17): the independent verifier (`gentle-ai-verify`, read-only) returned pass for S1, S2 and S3: it observed no-Node-API on the web graph (matches only in comments), `core/attenuation/biscuit.js` as the single `.wasm` reader, `getBiscuit()` before `try` on the library-gated exports (`index.js:556,656,673,693`; `certificate.js:263,310,394`), 1277 digest-parity checks vs `node:crypto`, 11/11 loud-unbound checks, 14/14 web-bound probes incl. certificate mint/read/verify, 36/37 baseline differential lines identical with the single differing line being an `attenuate` token (randomized Ed25519 signature bytes; both sides `ok:true`, claims cross-verified). Its two suggested regression tests were added in commit 2719ccd (loud wiring error when unbound; certificate mint/read/verify on the web-bound wasm with no Node-entry import): focused 7/7, full suite 189/189, exit 0. Slice boundary: T1 code ff0767e (486 lines, own commit because Risk names high-risk item 3) plus the test-only 2719ccd; T2 is docs-only (c60e25d + adb21a3); the branch totals 741 authored lines across 4 commits, so the delivery shape (single PR or split) is the user's call when publishing.
L7 (review, 2026-12-17): native review of the committed range main..a086e53 (Receipt-driven development on; tier high, escalated item 3, frozen 742 original changed lines): lineage review-8c7cbef7587e2cbb, four lenses (risk, resilience, readability, reliability) plus the refuter. One correction finding, R2-001 (readability, CRITICAL, deterministic, introduced) at core/attenuation/biscuit-core.js:53-62: the one-instance guard was a check-then-act across an await, so two concurrent instantiateBiscuit calls both passed it and bound the same glue module, and the WeakSet duplicate obscured it. Nine non-blocking advisory findings were recorded (two WARNINGs on the same race; R4-bom-decode-parity WARNING: TextDecoder strips a leading BOM where Buffer.toString("utf8") kept U+FEFF; R2-002 and R3-stale-total-export-contract on the "never throws" header text; R2-003 test coupling; R3-base64url-direct-pin; R4-digest-cpu-unmeasured; R1-handrolled-sha256-revocation).
L8 (evidence, 2026-12-17): correction plan captured for R2-001 — 80 correction diff lines declared of the frozen 200 budget. T3 committed a086e53, 41 diff lines: biscuit-core.js keeps one state variable (null | BINDING sentinel | glue), claims the single instance synchronously before the first await and releases the claim if instantiation throws; tests/unit/attenuation-web.test.mjs races two concurrent instantiateBiscuit calls and asserts one fulfilled binding and one "one instance per process" refusal. Observed: RED before the fix 3 pass / 1 fail, exit 1; GREEN after focused 7/7, full suite 189/189, conformance 42/42, exit 0.
L9 (review, 2026-12-17): the targeted validator (provider_targeted_validator) approved the correction and the exact acknowledge-approved continuation burned the authority (consumed revision sha256:965bd8d338e4be301c3873a38a2fd3c0508653ece78e04ca441ac95729d342b8). Review closed; delivery is ordinary repository policy (nothing pushed, no PR). The branch tip after this record commit is docs-only beyond the approved candidate a086e53.
L10 (follow-up, 2026-12-17): the advisory findings stay separate later work: align utf8Decode with Buffer.toString("utf8") parity on a leading BOM (TextDecoder ignoreBOM), state the loud wiring error in the index.js and certificate header contract, decouple the second-instantiation test from the binding test, pin fromBase64Url's accept/reject table directly, and record one timing measurement for the pure-JS digest at the documented token-size bound.
