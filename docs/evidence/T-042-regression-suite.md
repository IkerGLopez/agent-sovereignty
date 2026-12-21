# T-042 — offline regression entrypoint, guarantee traceability matrix gate, and CI

Spec: `odd/tasks/phase4.md` **S3** (plan T-042). Checks: `CT-SUITE-01` (NFR-08, plan.md:243),
`GUARANTEE-MATRIX-01` (SEC-11, plan.md:223; plan.md:1961-2007 §6.8.8; §6.6.4 polarity),
D-T042-CI (docs/decisions.md:113-124; plan.md:1650-1660).
Branch: `feat/phase4-evaluation`. Nothing was committed.

## What changed

| File | Change |
| --- | --- |
| `package.json` | Added `scripts`: `test` (offline suite: unit + integration + property + contract + adversarial), `test:e2e` (browser/model-dependent E2E, separate), `test:guarantee-matrix` (the matrix gate test on its own). No dependency added. |
| `scripts/guarantee-matrix.json` | The populated matrix: the nine `[G1]`–`[G9]` rows and the five mandatory test blocks of `[CONST §4]` from plan 6.8.8, the positive/negative evidence map from plan §6.6.4, the three documented traceability gaps of 6.8.8, and per-id resolution notes. |
| `scripts/guarantee-matrix.mjs` | Data loader, test-id index (`buildTestIndex`), the check function (`checkMatrix`), the report formatter and a CLI (`node scripts/guarantee-matrix.mjs [--matrix <file>] [--root <dir>]`, exit 0/1, exit 2 on unreadable inputs). Since the Phase 4 follow-ups (`docs/evidence/review-followups-1.md`) an id resolves only from a test declaration name, the index is required, and resolution is gated by `expectedUnresolvedTestIds`. |
| `tests/contract/guarantee-matrix.test.mjs` | `GUARANTEE-MATRIX-01` gate (14 tests) plus one entrypoint/CI guard for `CT-SUITE-01` and D-T042-CI (15 in total). |
| `tests/contract/guarantee-matrix-fixtures/*.json` | Three sabotaged matrices proving the gate fails: missing task, missing test, missing negative evidence. |
| `.github/workflows/ci.yml` | One workflow per the owner note and D-T042-CI (risk item 5 — `delivery or environment`). |
| `docs/evidence/T-042-regression-suite.md` | This evidence record. |

Exact scripts added to `package.json`:

```json
"test": "node --test \"tests/unit/**/*.test.mjs\" \"tests/integration/**/*.test.mjs\" \"tests/property/**/*.test.mjs\" \"tests/contract/**/*.test.mjs\" \"tests/adversarial/**/*.test.mjs\"",
"test:e2e": "node --test \"tests/e2e/**/*.test.mjs\"",
"test:guarantee-matrix": "node --test tests/contract/guarantee-matrix.test.mjs"
```

No shell glob is used: the quoted globs are expanded by `node --test` itself (Node 22 built-in,
tested on this Node 22.23.1), so the same string works in `sh` and in `cmd.exe`.

## Observed runs

All runs on Node v22.23.1 (WSL, `/mnt/d/dev/open-agentic-web-hackathon`), candidate = working
tree of this task.

| Command | Observed result |
| --- | --- |
| `pnpm run test` **before** the script existed (RED) | exit **1**: `ERR_PNPM_NO_SCRIPT` — `Missing script: test` |
| `node --test tests/contract/guarantee-matrix.test.mjs` **before** the module and matrix existed (RED) | exit **1**: `ERR_MODULE_NOT_FOUND: Cannot find module .../scripts/guarantee-matrix.mjs` |
| `pnpm test` | exit **0**: `# tests 289`, `# pass 289`, `# fail 0`, `# skipped 0`, duration 34.5 s |
| per-level counts under the same globs | `tests/unit` 143 pass / 0 fail; `tests/integration` 113 / 0; `tests/property` 15 / 0; `tests/contract` 11 / 0; `tests/adversarial` 7 / 0 (143+113+15+11+7 = 289) |
| `pnpm run test:guarantee-matrix` | exit **0**: `# tests 8`, `# pass 8`, `# fail 0` (before the Phase 4 follow-ups; 15 tests now, `docs/evidence/review-followups-1.md`) |
| `node scripts/guarantee-matrix.mjs` | exit **0**: `OK: 9 guarantee rows, 5 mandatory blocks, 0 failures, 10 unresolved test ids, 8 polarity discrepancies, 3 documented gaps` (10 after the S1 declaration-name resolution; 8 at the time of T-042) |
| `node scripts/guarantee-matrix.mjs --matrix tests/contract/guarantee-matrix-fixtures/sabotage-missing-test.json` | exit **1**: `FAIL [G2] ROW_TESTS_MISSING`, `FAIL CONST4-ADAPTERS ROW_TESTS_MISSING`, `FAILED: 1 guarantee rows, 1 mandatory blocks, 2 failures, ...` |
| `node scripts/conformance.mjs` | exit **0**: `OK: 42/42 checks passed` |
| `node scripts/live-probes.mjs --self-test` | exit **0**: `OK: self-test 4/4 cases passed` |

`pnpm test` covers `tests/contract/benchmark.test.mjs`, `tests/adversarial/adv-peer-01.test.mjs`,
`tests/adversarial/adv-model-01.test.mjs`, `tests/adversarial/suite.test.mjs` and
`tests/integration/adv-llm-01.test.mjs` / `tests/integration/adv-llm-03.test.mjs` (the contract
and adversarial globs), and it excludes `tests/e2e` (asserted in the contract test).

Offline: the suite needs no deployed origin, model provider or network; the harnesses bind loopback
servers only, and the non-loopback `http(s)` literals that appear in offline test files (synthetic
`.pages.dev`, `api.otari.ai`, `opencode.ai` names in manifest/fixture data) are never contacted.
The browser/model-dependent E2E suite (`pnpm run test:e2e`) was **not** run here and does not run
under `pnpm test`.

## Guarantee → requirement → task → test matrix

Source: plan.md:1961-2007 §6.8.8 (rows verbatim, ranges expanded to ids); polarity from
plan.md:1238-1248 §6.6.4. Data: `scripts/guarantee-matrix.json`.

| Guarantee | Requirements | Tasks | Positive evidence (§6.6.4) | Negative evidence (§6.6.4) | §6.8.8 tests |
| --- | --- | --- | --- | --- | --- |
| `[G1]` deny-by-default disclosure | CORE-09, SEC-04, CRY-10 | T-010, T-011, T-021, T-031, T-028 | E2E-SCN-01 | E2E-SCN-02, IT-FLOW-01, ADV-PEER-01, IT-CRY-10 | E2E-SCN-01, E2E-SCN-02, IT-FLOW-01, ADV-PEER-01, IT-CRY-10 |
| `[G2]` monotonic attenuation | CORE-04, SEC-05, CRY-02 | T-012, T-013, T-023 | PT-ATT-01 | PT-ATT-02, PT-ATT-03, ADV-PEER-01, IT-CRY-03 | PT-ATT-01…03, ADV-PEER-01, IT-CRY-03 |
| `[G3]` deterministic enforcement | CORE-01, CORE-03, SEC-03 | T-011, T-040 | UT-DEC-02 | ADV-MODEL-01, IT-MED-01 | UT-DEC-01, UT-DEC-02, ADV-MODEL-01 |
| `[G4]` fail-closed revocation | CORE-05, SEC-07, REV-01…09 | T-014, T-018, T-019, T-032 | IT-REV-03 | UT-REV-01, UT-REV-04, IT-REV-05, UT-REV-06, UT-REV-07, UT-REV-08, IT-REV-08, UT-REV-09, IT-REV-09 | same ten ids |
| `[G5]` verifiable receipt with provenance | CORE-06, SEC-10, CORE-08, RCP-01…08 | T-015, T-019, T-032 | UT-RCP-01, IT-RCP-04 | UT-RCP-02, UT-RCP-03, UT-RCP-05, UT-RCP-06, IT-RCP-07, UT-RCP-08 | UT-RCP-01…03, IT-RCP-04, UT-RCP-05, UT-RCP-06, IT-RCP-07, UT-RCP-08 |
| `[G6]` confirmation before write | SEC-12 | T-022 | E2E-SCN-05 | UT-ACT-01, IT-MED-03 | E2E-SCN-05, UT-ACT-01, IT-MED-03 |
| `[G7]` no observability disclosure | CORE-07, SEC-09, RCP-03…05 | T-016, T-042 | SEC-OBS-01 | SEC-OBS-02, SEC-OBS-03, SEC-LLM-05 | SEC-OBS-01…03, SEC-LLM-05 |
| `[G8]` complete mediation | SEC-06, SEC-07, MED-01…09 | T-004, T-021, T-024, T-026, T-027 | IT-CHOKE-01, IT-CHOKE-02 | IT-FC-02, UT-FC-01, IT-MED-06, IT-MED-07, IT-MED-08, IT-MED-09 | IT-CHOKE-01, IT-CHOKE-02, IT-MED-01…09, UT-FC-01, IT-FC-02 |
| `[G9]` labelled values absent from the model context | LLM-01…06 | T-017, T-025 | ADV-LLM-01, UT-LLM-02 | ADV-LLM-03, UT-LLM-04, SEC-LLM-06 | ADV-LLM-01, UT-LLM-02, ADV-LLM-03, UT-LLM-04, SEC-LLM-05, SEC-LLM-06 |

Mandatory test blocks of `[CONST §4]` (all five present, each with tasks and tests):

| Block id | Block | Tasks | Tests | Resolution |
| --- | --- | --- | --- | --- |
| `CONST4-CORE` | The whole security core, without exception | T-010…T-019 (10 ids) | `UT-*`, `PT-LABEL-*`, `PT-ATT-*` | `UT-*` → 26 discovered ids, `PT-LABEL-*` → 4, `PT-ATT-*` → 3 |
| `CONST4-ADAPTERS` | The OAW adapters | T-020…T-028 (9 ids) | `CT-TOL-*`, `IT-MED-*`, `IT-CHOKE-*`, `IT-FC-*`, `ADV-LLM-*`, IT-CRY-08 | 2, 9, 2, 1, 2 wildcard matches; IT-CRY-08 → `tests/integration/cry-08.test.mjs` |
| `CONST4-MCP` | Independent authorization validation in the MCP backend | T-032 | IT-MCP-01, IT-MCP-02, IT-CRY-06 | `tests/integration/mcp-01.test.mjs`, `mcp-02.test.mjs`, `cry-06.test.mjs` |
| `CONST4-E2E` | The critical security flows of the vertical scenario, end to end | T-034 | E2E-SCN-01, E2E-SCN-06 (S-r: E2E-SCN-02/-04/-05 stay at integration level) | `tests/e2e/t-034-end-to-end.test.mjs` (+ unit wiring tests naming the ids) |
| `CONST4-PROPERTY` | Invariant and property testing for the label algebra and attenuation | T-010, T-013 | PT-LABEL-01…04, PT-ATT-01…03 | `tests/property/labels.test.mjs`, `attenuation.test.mjs`, `attenuation-adapter.test.mjs` |

## Gaps reported by the gate (not hidden, not counted as passes)

1. **Unresolved test ids — 10.** Ids named by the plan matrix with no test declaration in the
   repository naming them (each printed with its row and a resolution note, and each declared in
   `expectedUnresolvedTestIds` since the S1 follow-up, `docs/evidence/review-followups-1.md`):
   `E2E-SCN-02` (the flow is exercised at integration level by `IT-CHOKE-02`;
   `tests/integration/choke-02.test.mjs` names `E2E-SCN-02` only in a comment), `E2E-SCN-05` (S-r:
   runs at integration level under IT-MED-03), `IT-FLOW-01` (S-r carrier of E2E-SCN-02;
   `tests/integration/choke-02.test.mjs` names E2E-SCN-02 directly), `IT-RCP-04`
   (independent receipt verification exercised by UT-RCP-01), `IT-RCP-07` (no other test names it),
   `IT-REV-03` (offline chain verification exercised by IT-CRY-03), `IT-REV-05` (fail-closed
   unknown status exercised by UT-REV-04 and UT-REV-08), `SEC-OBS-03` (error-path sanitisation in
   SEC-OBS-01 and `tests/adversarial/adv-model-01.test.mjs`), `SEC-LLM-06` (documentation only:
   `docs/threat-model.md`, `docs/evidence/T-025-llm-guard.md`), `UT-FC-01` (the fail-closed unit
   behaviour is exercised by `tests/unit/fc-01.test.mjs`, which names `UT-FC-01` only in its
   catalogue comment). `E2E-SCN-02` and `UT-FC-01` were resolved before only because their files
   mentioned the id in a comment; they are reported gaps now, never hidden.
   Three resolved ids (`E2E-SCN-01`, `E2E-SCN-06`, `SEC-OBS-02`) now resolve only to the browser
   E2E suite, because the unit files named them in comments only; they are reported under
   `Resolved only to the browser E2E suite` and are not run by `pnpm test`.
2. **Polarity discrepancies — 8** between the plan's own §6.6.4 positive/negative map and the
   §6.8.8 test list: `[G3]` IT-MED-01 (negative in §6.6.4, absent from the §6.8.8 test list);
   `[G3]` UT-DEC-01, `[G8]` IT-MED-01…05 and `[G9]` SEC-LLM-05 (listed in §6.8.8 with no
   positive/negative polarity in §6.6.4). §6.8.8 is used verbatim for the tests list and §6.6.4
   for the polarity, so the difference is reported rather than silently reconciled.
3. **Documented traceability gaps of plan 6.8.8 — 3**, carried verbatim and always printed:
   - `SEC-13` (one branch per change, owner approval) and the review hours are **manual**, with no
     automated test;
   - `[L14]`, `[L16]`, `[L18]`, `[L19]`, `[L20]`, `[L21]`, `[L22]`, `[L23]` are **limits, not
     guarantees** — `UT-CRY-01`, `IT-CRY-06`, `IT-MED-08`, `IT-MED-09`, `IT-CRY-08`, `IT-REV-09`,
     `UT-PROXY-01`, `SUB-QUOTA-01` assert the documented behaviour, not a stronger property;
   - `[G9]` is evidenced only at **declared sinks** (`[L7]`, `[L13]`): free-text paraphrase has no
     test and no mechanism, so the row is not a non-interference proof for the whole system.
   - The plan's "every row above is unexecuted" line is kept as a `historicalNote` (plan state at
     writing time); the rows are now executed by the offline suite above.

## CI (risk item 5 — delivery or environment)

`.github/workflows/ci.yml` follows the owner note (plan.md:1650-1660) and D-T042-CI
(docs/decisions.md:113-124): triggers on `push` and `pull_request`; Node 22 via `setup-node`;
`corepack enable`; `pnpm install --frozen-lockfile`; then `pnpm test`,
`node scripts/conformance.mjs`, `node scripts/live-probes.mjs --self-test`. `permissions:
contents: read`. No wrangler deploy, no secrets, no new dependency, and no browser probe.

Recorded limit: the browser probes (`scripts/receipts-probe.mjs`) stay a **local check** — a hosted
runner's preinstalled Chrome or Firefox is not part of the workflow (D-T042-CI allows them only if
`--browser` works there); the exclusion is asserted by the contract test.

## Remote CI run (recorded at closure)

- The workflow is now **executed on GitHub Actions**: after `main` reached `a06119c` and
  `feat/phase4-evaluation` reached `fab11fa`, the owner reported the `ci` workflow run green
  (2026-12-21). This closes the earlier `R3-ci-never-executed` unverified item; the local YAML
  assertions in `tests/contract/guarantee-matrix.test.mjs` stay as the offline guard.

## What remains unverified

- `pnpm run test:e2e` (browser + model provider) was deliberately not run here; it is the separate
  documented command and is never invoked by `pnpm test`.
- No live origin probe (`node scripts/live-probes.mjs --origin ...`) was run; only `--self-test`.
- The browser probes (`scripts/receipts-probe.mjs`) stay a local check, not part of CI (D-T042-CI).
