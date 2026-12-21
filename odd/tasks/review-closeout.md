# Phase 4 closeout — review advisory findings, name-only gaps and polarity map

Source: `odd/tasks/phase4-followups.md` L2/L3 (native review `review-0263665039ec1515` follow-ups); user decisions 2026-12-21; branch `feat/phase4-review-closeout`.
Every artefact produced here is English; evidence is the observed run, not a claim.

## Specs

**S1 — declaration-name lexer (advisories R1-001, R1-002, R3-declaration-lexer-heuristic).** A concrete test id resolves only when it appears in an actual test declaration name, never because a plain string literal, template literal or non-declaration expression contains declaration-shaped text. `extractDeclaredTestNames` keeps the documented categories — the name literal (string or template) of a `test(...)`, `it(...)` or `describe(...)` call (any `.<variant>`), and an exported suite/test declaration (`export const X = [...]` / `{...}` literal with an `id:`/`name:` string field) — while a comment, a plain string literal holding `test("...")` text, an exported bare string or any other string data names nothing. Existing real resolutions stay exactly as they are (no id that resolves through a real declaration name today may stop resolving). Contract tests (RED before GREEN): (a) a scratch test file whose only mention of an id is inside a plain string literal that looks like a declaration call (`const fixture = 'test("UT-STR-01 ...", () => {})'`) leaves that id unresolved; (b) the existing S1 contract test still passes (`UT-DECL-01`, `IT-DECL-02`, `ADV-DECL-03` resolve; comment/prose mentions do not).

**S2 — the two unproved resolution-gate failure codes (advisory R3-unproved-gating-codes).** Contract tests exercise both codes the resolution gate emits: `UNKNOWN_UNRESOLVED_TEST_ID` (an id declared in `expectedUnresolvedTestIds` that no matrix row names → `ok: false`, the failure names the id and no-row message, report renders FAILED) and `EXPECTED_UNRESOLVED_MALFORMED` (an `expectedUnresolvedTestIds` present but not an array → `ok: false` with that code and its message). Both assertions fail before the code (they do not exist in the test file) and pass after.

**S3 — name-only traceability gaps.** The eight ids whose behaviour is already exercised by another test get their id in the carrier declaration's name, and leave `expectedUnresolvedTestIds`; `IT-RCP-07` and `SEC-LLM-06` (no backing test at all) stay declared unresolved gaps — naming them without a backing assertion would fake traceability and writing new tests is new coverage work outside this closeout. Carrier declarations:
- `E2E-SCN-02`, `IT-FLOW-01` → `tests/integration/choke-02.test.mjs` (`IT-CHOKE-02`, line 35);
- `E2E-SCN-05` → `tests/integration/med-03.test.mjs` (`IT-MED-03` confirmed write, line 129);
- `IT-RCP-04` → `tests/unit/receipts.test.mjs` (`UT-RCP-01`, line 78);
- `IT-REV-03` → `tests/integration/cry-03.test.mjs` (`IT-CRY-03` offline chain accepted, line 119);
- `IT-REV-05` → `tests/unit/revocation.test.mjs` (`UT-REV-04` fail-closed unknown state, line 151);
- `SEC-OBS-03` → `tests/unit/observability.test.mjs` error-path sanitisation declaration (line 118);
- `UT-FC-01` → `tests/unit/fc-01.test.mjs` (frozen failure classes and reason codes, line 30).
Result: the gate passes with 2 unresolved ids and 0 unexpected/stale; `resolutionNotes` keeps notes only for the two remaining gaps; contract tests assert the 2 declared ids, the 8 resolved ids and `Unresolved test ids (2)` in the report.

**S4 — polarity discrepancies (8).** Complete the §6.6.4 polarity map in `plan.md` and the mirror `positive`/`negative` data in `scripts/guarantee-matrix.json`, with polarity derived from what each test asserts (refusal/absence = negative; allowed path and totality/determinism = positive), plus the §6.8.8 test list where the map was right and the list was missing an id:
- `[G3]` positive: add `UT-DEC-01` (exhaustive: every request yields exactly one of the five decisions); §6.8.8 `[G3]` test list adds `IT-MED-01` (already negative in §6.6.4);
- `[G8]` negative: add `IT-MED-01`, `IT-MED-02`, `IT-MED-03`, `IT-MED-04` (refusals, filtering, write without confirmation refused, decline/unset hook refuses); positive: add `IT-MED-05` (the fetch catch-all keeps the allowed streamed response readable);
- `[G9]` negative: add `SEC-LLM-05` (refused label set never sent, refused field holds no value).
Result: the matrix CLI reports 0 polarity discrepancies; a contract test pins `result.gaps.polarity.length === 0` on the committed matrix and the new classifications.

**S5 — evidence and current-state docs.** `docs/evidence/review-closeout-1.md` records the observed RED/GREEN runs for S1–S4 (commands, exit codes, counts). Current-state docs (`docs/threat-model.md` gap list) state the closed 8 gaps and the 0 polarity discrepancies; historical evidence records (`docs/evidence/T-042-regression-suite.md`, `docs/evidence/T-043-threat-model-revision.md`, the plan's T-043 results paragraph) stay as the observed state at their time, with the closeout referenced from the new evidence record.

## Tasks

| ID | Task | Spec | Route | Commit |
| --- | --- | --- | --- | --- |
| T1 | Harden the declaration-name lexer and prove the two resolution-gate codes | S1-S2 | inline | d06a9c7 |
| T2 | Close the eight name-only traceability gaps | S3 | inline | 1183d4b |
| T3 | Complete the §6.6.4 polarity map and the matrix data | S4 | inline | d409e25 |
| T4 | Record evidence and update the current-state docs | S5 | inline | commit pending |

## Log

L1 (user, 2026-12-21): Vamos a cerrar: Los advisory findings abiertos de review-0263665039ec1515, Gaps de trazabilidad que son solo de nombre, Discrepancias de polaridad (8)
L2 (user decisions, 2026-12-21): advisory findings scope = the 4 recorded codes (R1-001, R1-002, R3-declaration-lexer-heuristic, R3-unproved-gating-codes; the exact text of the 5 findings is not stored locally, the fifth stays outside scope); polarity = complete plan.md §6.6.4 + scripts/guarantee-matrix.json; name-only gaps = the user asked "Qué me recomendás?" — recommended and applied: name the 8 behaviour-backed ids in the carrier declaration and keep IT-RCP-07 and SEC-LLM-06 as declared gaps (no new tests).
L3 (T1, 2026-12-21): committed d06a9c7 on `feat/phase4-review-closeout`. S1: tokenizer replaces the comment/string regex heuristic; declaration-shaped text inside a plain string literal no longer resolves an id. RED before the rewrite: the new S1 closeout contract test failed (`expected false, actual true`: `UT-STR-01` resolved from a plain string literal), 18 tests / 17 pass / 1 fail. GREEN after: 18/18 pass. Differential check: previous script (`git show cd47a44:scripts/guarantee-matrix.mjs`, run from a temp file with `--matrix`/`--root`) vs new script produced byte-identical CLI output on the committed matrix (empty diff, both exit 0, 53 resolved ids); the only behaviour change is the rejected string-literal/exported-prose false positives. S2: `UNKNOWN_UNRESOLVED_TEST_ID` and `EXPECTED_UNRESOLVED_MALFORMED` already existed; their two new contract tests passed on first run (coverage gap closed, not a behaviour change).
L4 (T2, 2026-12-21): committed 1183d4b. S3: named `E2E-SCN-02`, `IT-FLOW-01`, `E2E-SCN-05`, `IT-RCP-04`, `IT-REV-03`, `IT-REV-05`, `SEC-OBS-03`, `UT-FC-01` in the carrier declarations that exercise them; trimmed `expectedUnresolvedTestIds` to `IT-RCP-07` and `SEC-LLM-06` (still declared, no backing test). CLI after: 2 unresolved ids, 0 failures (61 resolved ids, 3 resolved only to the browser E2E suite); contract test pins the 2 declared and 8 resolved.
L5 (T3, 2026-12-21): committed d409e25. S4: completed plan.md §6.6.4/§6.8.8 (`[G3]` positive adds `UT-DEC-01`, `[G3]` test list adds `IT-MED-01`; `[G8]` negative adds `IT-MED-01`…`IT-MED-04`, positive adds `IT-MED-05`; `[G9]` negative adds `SEC-LLM-05`) and the matching JSON polarity arrays. CLI after: 0 polarity discrepancies; contract test pins the zero count and the new classifications.
L6 (T4, 2026-12-21): S5 docs in the worktree (commit pending): `docs/evidence/review-closeout-1.md` records the observed RED/GREEN and S1–S4 runs; `docs/threat-model.md` current-state gap lists updated; historical evidence records kept as at their time. Final observed runs: `node --test tests/contract/guarantee-matrix.test.mjs` exit 0 (19/19 pass), `pnpm test` exit 0 (300/300 pass, 0 skipped), `node scripts/guarantee-matrix.mjs` exit 0 (`OK: 9 guarantee rows, 5 mandatory blocks, 0 failures, 2 unresolved test ids, 0 polarity discrepancies, 3 documented gaps`; 61 resolved ids, 3 resolved only to browser E2E), `node scripts/conformance.mjs` exit 0 (42/42), `node scripts/live-probes.mjs --self-test` exit 0 (4/4).
