# Phase 4 follow-ups — native review advisory findings (WARNINGs)

Spec: `odd/tasks/phase4-followups.md` **T1** (S1–S4). Source: native review
`review-8a1b160d1edad2bc` of candidate `885f383..HEAD` (approved 2026-12-21, advisory findings
only); plan.md:1961-2007 §6.8.8; docs/decisions.md D-T042-CI.
Branch: `feat/phase4-evaluation`. Committed as one reviewable slice once T1 closed.
Environment: Node v22.23.1, pnpm 12.21.0, WSL `/mnt/d/dev/open-agentic-web-hackathon`.

## What changed

| File | Change |
| --- | --- |
| `scripts/guarantee-matrix.mjs` | S1: a concrete test id resolves only from a test declaration name (`test(...)`/`it(...)`/`describe(...)` name literal or an exported suite/test declaration), never from a comment-only or prose-only mention; comments are stripped before matching. S2: `checkMatrix` requires `options.index` (`INDEX_MISSING` instead of a vacuous `ok: true`), the dead per-file `level` bookkeeping is removed, `loadMatrix`/`buildTestIndex` raise `MatrixInputError` on unreadable or invalid inputs and the CLI prints a clean diagnostic and exits 2, a missing root / unreadable test directory / root with zero test files is an error, and resolution is gated by the matrix's `expectedUnresolvedTestIds`. |
| `scripts/guarantee-matrix.json` | `expectedUnresolvedTestIds` declares the ten observed unresolved concrete ids (the eight documented gaps plus `E2E-SCN-02` and `UT-FC-01`); resolution notes added for the two new gaps. |
| `tests/contract/guarantee-matrix.test.mjs` | Six new failure-mode tests and one preserve test: comment-only mention unresolved (S1), index required (R2-001), no dead level bookkeeping (R2-002), bad `--matrix` (R3-cli), bad `--root` (R3-root), resolution gating both directions (R3-resolution), explicit `--matrix`/`--root` and argv error path preserved; CI assertions for the pinned SHAs and `packageManager`. 15 tests total. |
| `.github/workflows/ci.yml` | `actions/checkout` and `actions/setup-node` pinned to the v4.4.0 commit SHAs with `# v4.4.0`; rest unchanged. |
| `package.json` | `"packageManager": "pnpm@12.21.0"`; scripts unchanged. |
| `docs/threat-model.md` | `[G1]`, `[G7]`, `[G8]`: the gap and resolution wording now matches what the gate reports (`E2E-SCN-02`, `UT-FC-01` unresolved; `E2E-SCN-01`, `E2E-SCN-06`, `SEC-OBS-02` resolved only to the browser E2E suite). |
| `docs/evidence/T-042-regression-suite.md` | Observed-run counts and the unresolved-gap list updated to the post-S1 report (10 unresolved ids, 15 contract tests); points here. |
| `docs/evidence/review-followups-1.md` | This record. |

## S1 — R1-matrix-mention-resolution

Rule: `extractDeclaredTestNames` strips JavaScript comments first, then indexes ids found only in
the name literal of a `test(...)`/`it(...)`/`describe(...)` declaration (double-quoted, single-quoted
or template literal) or in an exported suite/test declaration (`export const X = { id: "..." }` /
`export const X = "..."`). `SELF_TEST_FILE`
(`tests/contract/guarantee-matrix.test.mjs`) stays excluded from the index.

RED (before the implementation, with the new contract tests in place):

```
node --test tests/contract/guarantee-matrix.test.mjs
exit 1 — # tests 14, # pass 6, # fail 8
failing: "every test id named in the matrix resolves ... " (E2E-SCN-02 not yet reported),
         S1 comment-only resolution, S2 R2-001, S2 R2-002, S2 R3-cli-bad-matrix-crash,
         S2 R3-root-typo-green-gate, S2 R3-resolution-not-gated, CT-SUITE-01/D-T042-CI (no pins)
```

The S1 test builds a scratch root in the system temp directory with a `*.test.mjs` file naming
`UT-CMT-01`, `IT-CMT-02` and `UT-CMT-03` only in a line comment, a block comment and a string
literal, plus a second file declaring `UT-DECL-01` in `test("...")`, `IT-DECL-02` in
`test(\`...\`)` and `ADV-DECL-03` in an exported suite descriptor. Before the fix all six resolved;
after it only the three declared names resolve.

Observed resolution delta on the committed repository:

| State | Resolved ids | Unresolved gaps | Resolved only to browser E2E |
| --- | --- | --- | --- |
| before S1 (text mention) | 55 | 8 | 0 |
| after S1 (declaration name) | 53 | 10 | 3 |

Newly unresolved ids (mention-only before, now reported gaps, not hidden, added to
`expectedUnresolvedTestIds`):

- `E2E-SCN-02` — `tests/integration/choke-02.test.mjs` names it only in a line comment; the flow
  is exercised at integration level by `IT-CHOKE-02` in that file.
- `UT-FC-01` — `tests/unit/fc-01.test.mjs` (and `tests/integration/fc-02.test.mjs`) name it only in
  the catalogue comment; the file exercises the fail-closed unit behaviour without declaring the
  id in a test name.

Also now classified as resolved **only** to the browser E2E suite (the unit files named them in
comments only, so they were never unit-level id backing): `E2E-SCN-01`, `E2E-SCN-06`,
`SEC-OBS-02`. They stay resolved (their E2E declarations name them) and are printed under
`Resolved only to the browser E2E suite (3) — not run by pnpm test (NFR-08)`.

## S2 — matrix gate robustness

- **R2-001.** `checkMatrix` requires `options.index` from `buildTestIndex(root)`; the JSDoc no
  longer claims an implicit repository scan. A missing or malformed index records
  `INDEX_MISSING` and the result is `ok: false` (`FAILED:` in the report), never a vacuous
  `ok: true`.
- **R2-002.** `buildTestIndex` no longer stores a per-file `level` or discards it with `void level`;
  `index.files` is a list of repository-relative `*.test.mjs` paths.
- **R3-cli-bad-matrix-crash.** `loadMatrix` throws `MatrixInputError` on unreadable or invalid
  JSON; the CLI prints `guarantee-matrix: <diagnostic>` plus the usage line on stderr and exits 2,
  with no stack trace and no unhandled rejection.
- **R3-root-typo-green-gate.** A missing root, an unreadable test directory and a root with zero
  test files each fail cleanly with exit 2; none can print `OK:` or exit 0.
- **R3-resolution-not-gated.** `expectedUnresolvedTestIds` in `scripts/guarantee-matrix.json`
  declares the ten expected unresolved concrete ids. The gate fails on
  `UNEXPECTED_UNRESOLVED_TEST_ID` (an undeclared unresolved id), on `STALE_UNRESOLVED_TEST_ID` (a
  declared id that now resolves), on `UNKNOWN_UNRESOLVED_TEST_ID` (a declared id no matrix row
  names) and on `EXPECTED_UNRESOLVED_MALFORMED`. Declared ids stay printed as gaps, annotated
  `(declared in expectedUnresolvedTestIds)`.

Observed CLI probes (scratch inputs under the system temp directory):

| Probe | Observed |
| --- | --- |
| `node scripts/guarantee-matrix.mjs --matrix tests/contract/guarantee-matrix-fixtures/sabotage-missing-test.json` | exit **1**: `FAILED: 1 guarantee rows, 1 mandatory blocks, 2 failures, 0 unresolved test ids, ...` |
| `node scripts/guarantee-matrix.mjs --matrix /tmp/does-not-exist-gm-1234.json` | exit **2**: stderr `guarantee-matrix: cannot read matrix file /tmp/does-not-exist-gm-1234.json: ENOENT` + usage, no stack trace |
| invalid JSON matrix (`{ "guarantees": [ oops`) | exit **2**: stderr `guarantee-matrix: matrix file <path> is not valid JSON: ...` + usage |
| `node scripts/guarantee-matrix.mjs --root /tmp/no-such-root-gm-1234` | exit **2**: stderr `guarantee-matrix: root directory is missing or unreadable: ... (ENOENT)` + usage |
| root with `tests/unit/notes.txt` only (zero test files) | exit **2**: stderr `guarantee-matrix: no *.test.mjs files under <root>/tests for the levels unit, integration, property, contract, adversarial, e2e` + usage |
| root where `tests/unit` is a regular file (`ENOTDIR`) | exit **2**: stderr `guarantee-matrix: cannot read test directory <root>/tests/unit: ENOTDIR` + usage |
| root with one scratch test file (`UT-ONLY-01`) backing none of the matrix | exit **1**: `FAILED: 9 guarantee rows, 5 mandatory blocks, 53 failures, 70 unresolved test ids, ...`, 53 × `UNEXPECTED_UNRESOLVED_TEST_ID` |

## S3 — CI supply chain and remote-run note

`.github/workflows/ci.yml` now pins, with the workflow otherwise unchanged:

| Action | Pin | Comment |
| --- | --- | --- |
| `actions/checkout` | `11d5960a326750d5838078e36cf38b85af677262` | `# v4.4.0` |
| `actions/setup-node` | `49933ea5288caeca8642d1e84afbd3f7d6820020` | `# v4.4.0` |

Source of the SHAs: the tag-resolution record in `odd/tasks/phase4-followups.md` S3 — the GitHub
API refs of tag `v4.4.0` resolved on 2026-12-21. The network was not queried again in this task;
the contract test asserts the exact SHAs and that no mutable `@vN` tag remains.

`package.json` adds `"packageManager": "pnpm@12.21.0"` (the local pnpm 12.21.0 that produced the
committed `pnpm-lock.yaml`, lockfileVersion 9.0). The offline suite is unaffected: `pnpm test`
exits 0 (see the table below).

Observed side effect of the pin, kept with the pin: with `packageManager` present, pnpm 12.21.0
rewrites `pnpm-lock.yaml` on `pnpm test`. The rewrite prepends a second YAML document carrying
`packageManagerDependencies: pnpm 12.21.0` and the `@pnpm/exe.*` packages (167 inserted lines, 0
deleted; the original lockfile document is preserved). The parent approved keeping the regenerated
lockfile with the `packageManager` pin, and `pnpm install --frozen-lockfile --offline` exits 0 with
it (`Lockfile is up to date, resolution step is skipped`).

**R3-ci-never-executed closed after the push.** At T1 time the branch was not pushed, so no remote
run existed; after `main` reached `a06119c` and `feat/phase4-evaluation` reached `fab11fa`, the
owner reported the `ci` workflow run green (2026-12-21). `pnpm-lock.yaml` is committed alongside the
pin, the package manager is pinned, and the workflow YAML is asserted by the contract test.

## S4 — observed runs (final candidate of T1)

| Command | Observed result |
| --- | --- |
| `node --test tests/contract/guarantee-matrix.test.mjs` (RED, before implementation) | exit **1**: `# tests 14`, `# pass 6`, `# fail 8` |
| `node --test tests/contract/guarantee-matrix.test.mjs` (GREEN, before the preserve test) | exit **0**: `# tests 14`, `# pass 14`, `# fail 0` |
| `node --test tests/contract/guarantee-matrix.test.mjs` (final) | exit **0**: `# tests 15`, `# pass 15`, `# fail 0` |
| `pnpm test` | exit **0**: `# tests 296`, `# pass 296`, `# fail 0`, `# skipped 0` (289 before this task) |
| `node scripts/guarantee-matrix.mjs` | exit **0**: `OK: 9 guarantee rows, 5 mandatory blocks, 0 failures, 10 unresolved test ids, 8 polarity discrepancies, 3 documented gaps` (53 resolved ids, 3 resolved only to E2E) |
| `node scripts/conformance.mjs` | exit **0**: `OK: 42/42 checks passed` |
| `node scripts/live-probes.mjs --self-test` | exit **0**: `OK: self-test 4/4 cases passed` |
| sabotaged/missing/invalid matrix, missing/empty/unreadable root probes | exits **1/2** as in the S2 table above |

## What remains unverified

- None from T1's scope: `R3-ci-never-executed` is closed by the owner-reported green `ci` run on
  GitHub Actions after the push of `main` (`a06119c`) and `feat/phase4-evaluation` (`fab11fa`),
  recorded in `docs/evidence/T-042-regression-suite.md`.
- `pnpm run test:e2e` (browser + model provider) was not run; it is the separate documented command
  and is never invoked by `pnpm test`.
- No live origin probe (`node scripts/live-probes.mjs --origin ...`) was run; only `--self-test`.

## Spec coverage

- S1 — covered (declaration-name resolution, SELF_TEST_FILE exclusion kept, contract test with a
  scratch comment-only file, newly unresolved ids reported honestly and documented).
- S2 — covered (R2-001, R2-002, R3-cli-bad-matrix-crash, R3-root-typo-green-gate,
  R3-resolution-not-gated, each with a contract test and the committed matrix still passing).
- S3 — covered (both actions pinned to the v4.4.0 SHAs, `packageManager` pinned, workflow otherwise
  unchanged, contract test updated; remote execution recorded as unverified; the `pnpm-lock.yaml`
  rewrite recorded for the parent).
- S4 — covered (this record with the observed RED/GREEN runs, pins and their source, the remaining
  unverified item).
