# Phase 4 closeout — review advisory findings, name-only gaps and polarity map

Spec: `odd/tasks/review-closeout.md` S1–S5 (T1–T4). Source: native review
`review-0263665039ec1515` advisory findings (R1-001, R1-002,
R3-declaration-lexer-heuristic, R3-unproved-gating-codes), the eight name-only traceability
gaps and the eight polarity discrepancies; user decisions 2026-12-21. Branch:
`feat/phase4-review-closeout` (T1 `d06a9c7`, T2 `1183d4b`, T3 `d409e25`, T4 `d1a2af0`). Environment: Node v22.23.1, pnpm 12.21.0.

## What changed

| Commit | File | Change |
| --- | --- | --- |
| `d06a9c7` (T1) | `scripts/guarantee-matrix.mjs` | S1: the regex comment-stripping pair is replaced by a small tokenizer over comments, whitespace and string/template literals; a concrete test id resolves only from the name literal of a real `test(...)`/`it(...)`/`describe(...)` call (any `.<variant>`) or an exported suite/test declaration (`export const X = [...]`/`{...}` literal with an `id:`/`name:` string field), never from a plain string literal containing declaration-shaped text or an exported prose string. |
| `d06a9c7` (T1) | `tests/contract/guarantee-matrix.test.mjs` | S1 closeout test (scratch test file whose only mention of `UT-STR-01`…`UT-STR-05` is inside plain string/template literals or exported prose; an exported descriptor id still resolves). S2 closeout tests for `UNKNOWN_UNRESOLVED_TEST_ID` and `EXPECTED_UNRESOLVED_MALFORMED`. 18 tests after T1. |
| `1183d4b` (T2) | `tests/integration/choke-02.test.mjs`, `tests/integration/med-03.test.mjs`, `tests/unit/receipts.test.mjs`, `tests/integration/cry-03.test.mjs`, `tests/unit/revocation.test.mjs`, `tests/unit/observability.test.mjs`, `tests/unit/fc-01.test.mjs` | S3: the eight behaviour-backed ids (`E2E-SCN-02`, `IT-FLOW-01`, `E2E-SCN-05`, `IT-RCP-04`, `IT-REV-03`, `IT-REV-05`, `SEC-OBS-03`, `UT-FC-01`) named in the carrier test declaration's name. |
| `1183d4b` (T2) | `scripts/guarantee-matrix.json` | S3: `expectedUnresolvedTestIds` trimmed to `IT-RCP-07`, `SEC-LLM-06`; `resolutionNotes` keeps only the two remaining gaps. |
| `1183d4b` (T2) | `tests/contract/guarantee-matrix.test.mjs` | S3: contract test pins the two declared gaps, the eight closed resolutions and `Unresolved test ids (2)`. |
| `d409e25` (T3) | `plan.md` §6.6.4, §6.8.8 | S4: polarity map completed — `[G3]` positive adds `UT-DEC-01`, §6.8.8 `[G3]` test list adds `IT-MED-01`; `[G8]` negative adds `IT-MED-01`…`IT-MED-04`, positive adds `IT-MED-05`; `[G9]` negative adds `SEC-LLM-05`. |
| `d409e25` (T3) | `scripts/guarantee-matrix.json` | S4: mirror `positive`/`negative` arrays and `[G3]`/`[G8]`/`[G9]` test lists match §6.6.4/§6.8.8; polarity source line updated to `plan.md:1238-1250`. |
| `d409e25` (T3) | `tests/contract/guarantee-matrix.test.mjs` | S4: contract test pins `result.gaps.polarity.length === 0`, `Polarity discrepancies (0)` and the new classifications. 19 tests after T3. |
| `d1a2af0` (T4) | `docs/threat-model.md`, `docs/evidence/review-closeout-1.md`, `odd/tasks/review-closeout.md`, `odd/tasks/phase4-followups.md` | S5: current-state threat-model gap lists updated for the 8 closed gaps and 0 polarity discrepancies; this evidence record; closeout task log and follow-ups log. Historical evidence records (`T-042`, `T-043`, plan T-043 results paragraph) are left as the state at their time. |

## S1 — declaration-name lexer (R1-001, R1-002, R3-declaration-lexer-heuristic)

Rule: `extractDeclaredTestNames` tokenizes comments, whitespace and string/template literals,
so a concrete id resolves only when the declaration-name categories name it — the name
literal of a `test(...)`/`it(...)`/`describe(...)` call (any `.<variant>`) or an exported
suite/test declaration (`export const X = [...]`/`{...}` literal with an `id:`/`name:` string field).
A plain string literal holding declaration-shaped text (`const fixture = 'test("UT-STR-01
...", () => {})'`), a template literal or an exported prose string names nothing; comments
and prose mention nothing as before. Existing real resolutions stay unchanged.

RED (before the tokenizer rewrite, with the T1 tests in place): the new contract test
`"S1 closeout: declaration-shaped text inside a plain string literal never resolves an id"`
failed — expected `false`, actual `true`: `UT-STR-01` resolved from inside a plain string
literal. That run had **18 tests, 17 pass, 1 fail** (the two S2 closeout tests passed on this
run; see S2).

GREEN (after the tokenizer rewrite): **18 tests, 18 pass, 0 fail**, exit 0 (contract file
after T1).

Differential check: the previous script (`git show cd47a44:scripts/guarantee-matrix.mjs`,
run from a temp file with `--matrix`/`--root`) and the new script produced **byte-identical
CLI output** on the committed matrix — `diff` empty, both exit 0, 53 resolved ids at that
point (before T2). The only behaviour change is the newly rejected false positives:
declaration-shaped text inside plain string/template literals and exported prose no longer
resolve an id. Real declaration names keep resolving.

## S2 — two unproved resolution-gate failure codes (R3-unproved-gating-codes)

Both codes, `UNKNOWN_UNRESOLVED_TEST_ID` (an id declared in `expectedUnresolvedTestIds` that
no matrix row names → `ok: false`, failure names the id and the no-row message, report
renders `FAILED`) and `EXPECTED_UNRESOLVED_MALFORMED` (an `expectedUnresolvedTestIds`
present but not an array → `ok: false` with that code and its message), **already existed in
`scripts/guarantee-matrix.mjs`**. The advisory was that no contract test proved them. The two
new T1 contract tests (`S2 closeout: UNKNOWN_UNRESOLVED_TEST_ID …` and
`S2 closeout: EXPECTED_UNRESOLVED_MALFORMED …`) **passed on their first run**: this is a
coverage gap closed by tests, not a behaviour change.

## S3 — eight name-only traceability gaps

The eight ids whose behaviour is already exercised were named in the carrier declaration's
test name:

| Id | Carrier declaration |
| --- | --- |
| `E2E-SCN-02`, `IT-FLOW-01` | `IT-CHOKE-02` (`tests/integration/choke-02.test.mjs:35`) |
| `E2E-SCN-05` | `IT-MED-03` (`tests/integration/med-03.test.mjs:129`) |
| `IT-RCP-04` | `UT-RCP-01` (`tests/unit/receipts.test.mjs:78`) |
| `IT-REV-03` | `IT-CRY-03` (`tests/integration/cry-03.test.mjs:119`) |
| `IT-REV-05` | `UT-REV-04` (`tests/unit/revocation.test.mjs:151`) |
| `SEC-OBS-03` | error-path sanitisation declaration (`tests/unit/observability.test.mjs:118`) |
| `UT-FC-01` | frozen failure classes and reason codes declaration (`tests/unit/fc-01.test.mjs:30`) |

`expectedUnresolvedTestIds` was trimmed to the two gaps with no backing test at all,
`IT-RCP-07` and `SEC-LLM-06`, which stay declared (naming them without a backing assertion
would fake traceability). After T2 the matrix CLI reports **2 unresolved ids and 0 failures**
(61 resolved ids, 3 resolved only to the browser E2E suite, 3 documented traceability gaps).

## S4 — eight polarity discrepancies

`plan.md` §6.6.4 and its §6.8.8 test list were completed from what each test asserts
(refusal/absence negative; allowed path and totality/determinism positive), with the mirror
`positive`/`negative` arrays in `scripts/guarantee-matrix.json`:

- `[G3]` positive adds `UT-DEC-01` (exhaustive totality of the five decisions); §6.8.8 `[G3]`
  test list adds `IT-MED-01` (already negative in §6.6.4).
- `[G8]` negative adds `IT-MED-01`, `IT-MED-02`, `IT-MED-03`, `IT-MED-04`; positive adds
  `IT-MED-05` (fetch catch-all keeps the streamed response readable).
- `[G9]` negative adds `SEC-LLM-05` (refused label set never sent; refused field holds no
  value).

After T3 the matrix CLI reports **0 polarity discrepancies** and the contract test pins the
zero count and the new classifications.

## S5 — observed runs (final candidate of T4)

| Command | Observed result |
| --- | --- |
| `node --test tests/contract/guarantee-matrix.test.mjs` | exit **0**: `# tests 19`, `# pass 19`, `# fail 0`, `# skipped 0` |
| `pnpm test` | exit **0**: `# tests 300`, `# pass 300`, `# fail 0`, `# skipped 0` |
| `node scripts/guarantee-matrix.mjs` | exit **0**: `OK: 9 guarantee rows, 5 mandatory blocks, 0 failures, 2 unresolved test ids, 0 polarity discrepancies, 3 documented gaps` (61 resolved ids, 3 resolved only to the browser E2E suite) |
| `node scripts/conformance.mjs` | exit **0**: `OK: 42/42 checks passed` |
| `node scripts/live-probes.mjs --self-test` | exit **0**: `OK: self-test 4/4 cases passed` |

Contract tests grew 15 → 18 (T1: S1 closeout + two S2 closeout) → 19 (T3: S4 closeout);
`pnpm test` grew 296 → 300. The matrix CLI now reports 2 unresolved ids (down from 10) and 0
polarity discrepancies (down from 8), with 0 failures.

## What remains unverified

- No live origin probe (`node scripts/live-probes.mjs --origin ...`) was run; only
  `--self-test`.
- `pnpm run test:e2e` (browser + model provider) was not run; it is the separate documented
  command and is never invoked by `pnpm test`.
- `IT-RCP-07` and `SEC-LLM-06` remain declared unresolved gaps: no test backs them and this
  closeout does not add new coverage tests for them.

## Spec coverage

- S1 — covered (tokenizer replaces the string/comment regex heuristic; real declarations still
  resolve; the differential check shows no unintended CLI change; RED before GREEN recorded).
- S2 — covered (both failure codes exercised by contract tests; explicitly recorded as an
  existing-code coverage gap, not a behaviour change).
- S3 — covered (eight ids named in the carrier declarations, `expectedUnresolvedTestIds`
  trimmed to 2, CLI 0 failures, contract test pins the 2 declared and 8 resolved).
- S4 — covered (plan §6.6.4/§6.8.8 and JSON polarity arrays completed, CLI 0 polarity
  discrepancies, contract test pins zero and the classifications).
- S5 — covered (this record; `docs/threat-model.md` current-state gap lists and the closeout
  task log updated; historical evidence kept as the state at its time).
