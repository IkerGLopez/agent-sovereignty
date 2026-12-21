# T-043 evidence — threat model revisited: guarantees `[G1]`–`[G9]` and limits `[L1]`–`[L23]` in the light of Phase 3–4 results (spec S4)

Date: 2026-12-21. Task: plan T-043 (`plan.md:1646`), spec **S4** of `odd/tasks/phase4.md`.
Clauses: plan.md §6.11.4 register paragraph (`plan.md:2437-2440`), plan.md:1957-1959
(`[H#]` is evidence only when the probe has run and its output recorded), threat model
`docs/threat-model.md` (`[G1]`–`[G9]`, `[L1]`–`[L23]`), plan.md §6.8.8
(`plan.md:1961-2007`). No production code, dependency, runtime module or artifact was changed;
no commit was made.

## S# covered

**S4 — T-043 revisit the threat model, the guarantees `[G#]` and the limits `[L#]` in the light
of the Phase 3–4 results.** Covered: `docs/threat-model.md` revised (opening status, §7 every
`[G#]` marked demonstrated or not with observed evidence and declared scope/limits, §9 evidence
discipline; `[L1]`–`[L23]` table kept intact and no new limit added), plan.md §6.11.4 register
heading and paragraph updated to the observed state, and this evidence table. No linked `S#` is
left unsatisfied.

## Files changed

| File | Change |
| --- | --- |
| `docs/threat-model.md` | Opening paragraph revised (no longer "every guarantee not yet demonstrated"); §7 intro revised; each `[G1]`–`[G9]` "Demonstrated?" line replaced with **demonstrated** verdict, positive/negative test IDs and files, observed evidence records, named gaps, and scope/limits; §9 revised so the PoC is feasibility evidence and the guarantee demonstrations rest on observed test runs. Sections 1–6 and 8 (`[L1]`–`[L23]`) are unchanged. |
| `plan.md` | §6.11.4 only: heading and the register paragraph for `[G#]` updated to mark each guarantee in the light of the Phase 3–4 results with its evidence pointer, named unresolved/polarity gaps, and limits note. No other part of `plan.md` was touched. |
| `docs/evidence/T-043-threat-model-revision.md` | This evidence record. |

## Verification commands (observed in this task, repository root, Node v22.23.1)

`pnpm test` (offline suite: unit + integration + property + contract + adversarial; browser E2E
excluded per NFR-08):

```
# tests 289
# suites 0
# pass 289
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 20061.094883
exit code 0
```

`node scripts/conformance.mjs`:

```
OK: 42/42 checks passed
exit code 0
```

`node scripts/live-probes.mjs --self-test`:

```
OK: self-test 4/4 cases passed
exit code 0
```

`node scripts/guarantee-matrix.mjs`:

```
Failures (0):
OK: 9 guarantee rows, 5 mandatory blocks, 0 failures, 8 unresolved test ids, 8 polarity discrepancies, 3 documented gaps
exit code 0
```

The browser-dependent E2E suite (`pnpm run test:e2e`) was not part of T-043's required runs;
`E2E-SCN-01`/`E2E-SCN-06` observed browser runs come from the recorded evidence in
`docs/evidence/T-031-origin-a-inspector.md` and `docs/evidence/T-034-end-to-end.md`. No live
origin or provider probe was run in T-043; the live observations cited below are those already
recorded in `docs/evidence/T-035-session-certificate.md` and
`docs/evidence/T-036-inference-proxy.md`.

### TDD applicability exception

This task revises documentation and the register paragraph only; it changes no behaviour and
adds no executable code. A RED/GREEN implementation cycle is therefore not applicable. The
proportionate verification is the four required existing commands above plus the
guarantee-matrix gate; no test or assertion was edited or weakened.

## Per-`[G#]` evidence table

A guarantee is marked **demonstrated** only where the repository holds observed passing evidence
for both its positive and its negative side. All test files below were run by `pnpm test`
except where noted (the browser E2E files are observed in their own evidence records and are not
included by `pnpm test`; ids `E2E-SCN-01`/`E2E-SCN-02`/`E2E-SCN-06` are also named by unit or
integration tests that did run under `pnpm test`).

| Guarantee | Positive evidence (id, file, observed) | Negative evidence (id, file, observed) | Gaps / scope / limits |
| --- | --- | --- | --- |
| `[G1]` deny-by-default disclosure | `E2E-SCN-01` — `tests/e2e/t-034-end-to-end.test.mjs`, `tests/e2e/t-031-origin-a-inspector.test.mjs` (browser runs 2/2 in T-031, 6/6 in T-034); id also asserted in `tests/unit/t-030-scenario-fixtures.test.mjs`, `tests/unit/t-031-origin-a-page.test.mjs`, `tests/unit/t-034-e2e-wiring.test.mjs` | `E2E-SCN-02` — `tests/integration/choke-02.test.mjs`; `ADV-PEER-01` — `tests/adversarial/adv-peer-01.test.mjs`, `tests/integration/att-adapter.test.mjs`; `IT-CRY-10` — `tests/integration/cry-10.test.mjs`, `tests/integration/t-035-cry-10-mcp-write.test.mjs` (all in `pnpm test`; T-040 evidence, T-035 evidence) | `IT-FLOW-01` unresolved (no test file names it; S-r makes `E2E-SCN-02` its integration-level carrier). Scope: inside the mediation perimeter; limits `[L1]`–`[L7]`, `[L12]`, `[L13]` remain. |
| `[G2]` monotonic attenuation | `PT-ATT-01` — `tests/property/attenuation.test.mjs`, `tests/property/attenuation-adapter.test.mjs` (`pnpm test`; T-013, T-023 evidence) | `PT-ATT-02`, `PT-ATT-03` — same files; `ADV-PEER-01` — `tests/adversarial/adv-peer-01.test.mjs`, `tests/integration/att-adapter.test.mjs`; `IT-CRY-03` — `tests/integration/cry-03.test.mjs` (`pnpm test`; T-040 evidence) | T-033 chain tests and `E2E-SCN-01` additionally observe one real attenuation hop (`docs/evidence/T-033-origin-c-peer.md`, `docs/evidence/T-034-end-to-end.md`). Limits `[L14]`, `[L10]`, `[L9]`/`[L17]`, `[L8]`, `[L16]` remain. |
| `[G3]` deterministic enforcement | `UT-DEC-02` — `tests/unit/policy.test.mjs` (`pnpm test`; T-011 evidence) | `ADV-MODEL-01` — `tests/adversarial/adv-model-01.test.mjs`, `tests/adversarial/suite.test.mjs`; `IT-MED-01` — `tests/integration/med-01.test.mjs` (`pnpm test`; T-021, T-040 evidence) | Polarity discrepancies: `IT-MED-01` declared negative in §6.6.4 but absent from §6.8.8 list; `UT-DEC-01` in §6.8.8 with no §6.6.4 polarity (both exist and pass). Limits `[L3]`, `[L11]`, `[L5]`, `[L13]`, `[L23]` remain. |
| `[G4]` fail-closed revocation | `IT-REV-03` unresolved; active-accepted behaviour observed in `UT-REV-01` (`tests/unit/revocation.test.mjs`, both predicates pass with status active → `allow`) and `IT-CRY-03` (`tests/integration/cry-03.test.mjs`, chain verifies offline is accepted) | `UT-REV-01`, `UT-REV-04`, `UT-REV-06` — `tests/unit/revocation.test.mjs`; `UT-REV-07`, `UT-REV-08` — `tests/unit/revocation-list.test.mjs`; `IT-REV-08` — `tests/integration/rev-08.test.mjs`; `UT-REV-09` — `tests/unit/write-gate.test.mjs`; `IT-REV-09` — `tests/integration/rev-09.test.mjs` (`pnpm test`; T-014, T-018, T-019 evidence) | `IT-REV-03` unresolved (behaviour exercised by `UT-REV-01`/`IT-CRY-03`); `IT-REV-05` unresolved (unknown-status refusal exercised by `UT-REV-04`/`UT-REV-08`). Live `IT-REV-09` checks recorded in T-035 evidence (11/11 exit 0). Limits `[L8]`, `[L14]`, `[L15]`, `[L16]`, `[L21]`, `[L9]`/`[L17]` remain. |
| `[G5]` verifiable receipt with provenance | `UT-RCP-01` — `tests/unit/receipts.test.mjs` (`pnpm test`; T-015 evidence); `IT-RCP-04` unresolved (independent verification exercised by `UT-RCP-01`) | `UT-RCP-02`, `UT-RCP-03`, `UT-RCP-05`, `UT-RCP-06` — `tests/unit/receipts.test.mjs`; `UT-RCP-08` — `tests/unit/write-gate.test.mjs` (`pnpm test`; T-015, T-019 evidence) | `IT-RCP-04` unresolved (exercised by `UT-RCP-01`); `IT-RCP-07` unresolved and no other test file names it — gap stays reported. Signed receipts also observed in browser runs T-031, T-034, T-040. Limits `[L7]`, `[L10]`, `[L13]`, `[L16]`, `[L9]`/`[L17]` remain. |
| `[G6]` confirmation before write | `E2E-SCN-05` unresolved; confirmation-shown observed in `IT-MED-03` (`tests/integration/med-03.test.mjs`, confirmed write executes once with destination and arguments shown first) and `UT-ACT-01` (`tests/unit/act-01.test.mjs`, write confirmed with destination and arguments before execution) | `UT-ACT-01` — `tests/unit/act-01.test.mjs` (declined, unset, throwing, malformed cases do not execute); `IT-MED-03` — `tests/integration/med-03.test.mjs` (write without confirmation does not execute) (`pnpm test`; T-022 evidence; T-034 records IT-MED-03/04 5/5 preserved) | `E2E-SCN-05` unresolved (no test file names it; S-r keeps the id and runs the flow at integration level under `IT-MED-03`). Scope: wrapped `actions.execute`; limits `[L5]`, `[L19]`, `[L21]`, `[L11]` remain. |
| `[G7]` no observability disclosure | `SEC-OBS-01` — `tests/unit/observability.test.mjs` (`pnpm test`; T-016 evidence) | `SEC-OBS-02` — `tests/unit/t-031-origin-a-page.test.mjs` (and browser DOM snapshots in `tests/e2e/t-031-origin-a-inspector.test.mjs`, `tests/e2e/t-034-end-to-end.test.mjs`; T-031/T-034 evidence); `SEC-LLM-05` — `tests/unit/sec-llm-05.test.mjs` (`pnpm test`; T-025 evidence) | `SEC-OBS-03` unresolved (error-path sanitisation assertions in `SEC-OBS-01` and `tests/adversarial/adv-model-01.test.mjs`, T-040 evidence). Limits `[L7]`, `[L13]`, `[L6]`, `[L12]` remain. |
| `[G8]` complete mediation | `IT-CHOKE-01` — `tests/integration/choke-01.test.mjs`; `IT-CHOKE-02` — `tests/integration/choke-02.test.mjs` (`pnpm test`; T-021 evidence) | `IT-FC-02` — `tests/integration/fc-02.test.mjs`; `UT-FC-01` — `tests/unit/fc-01.test.mjs`; `IT-MED-06` — `tests/integration/med-06.test.mjs`; `IT-MED-07` — `tests/integration/med-07.test.mjs`; `IT-MED-08` — `tests/integration/med-08.test.mjs`; `IT-MED-09` — `tests/integration/med-09.test.mjs` (`pnpm test`; T-021, T-024, T-026, T-027 evidence) | Polarity discrepancies: `IT-MED-01`…`IT-MED-05` in §6.8.8 list with no §6.6.4 polarity (all exist in `tests/integration/med-01.test.mjs`…`med-05.test.mjs` and pass). Limits `[L2]`, `[L5]`, `[L11]`, `[L17]`/`[L9]`, `[L18]`, `[L19]`, `[L20]` remain. |
| `[G9]` labelled values absent from the model context | `ADV-LLM-01` — `tests/integration/adv-llm-01.test.mjs`, `tests/adversarial/suite.test.mjs`, `tests/adversarial/run.mjs`; `UT-LLM-02` — `tests/unit/vault.test.mjs` (`pnpm test`; T-025, T-040 evidence) | `ADV-LLM-03` — `tests/integration/adv-llm-03.test.mjs`, `tests/adversarial/suite.test.mjs`; `UT-LLM-04` — `tests/unit/vault.test.mjs`; `SEC-LLM-05` — `tests/unit/sec-llm-05.test.mjs` (`pnpm test`; T-025, T-040 evidence) | **Demonstrated at declared sinks only.** `SEC-LLM-06` unresolved (no test file names it; claim-scope sentence documentation only). Polarity discrepancy: `SEC-LLM-05` has no §6.6.4 polarity. `E2E-SCN-06` observes the hostile model-output refusal in the browser (T-034 evidence). Scope limits `[L7]`, `[L13]` (`[L12]` for provider retention); no free-text non-interference claim. |


## Unresolved test ids and polarity discrepancies (taken into account, not hidden)

Matrix command result: `OK: 9 guarantee rows, 5 mandatory blocks, 0 failures, 8 unresolved test
ids, 8 polarity discrepancies, 3 documented gaps`, exit 0.

Unresolved test ids (8), each named by the matrix with no test file in the repository:

| Id | Guarantee | How the guarantee is still evidenced / gap status |
| --- | --- | --- |
| `E2E-SCN-05` | `[G6]` | Positive confirmation-shown behaviour observed in `IT-MED-03` (`tests/integration/med-03.test.mjs`) and `UT-ACT-01` (`tests/unit/act-01.test.mjs`); S-r keeps the id at integration level. Gap named in threat model and register. |
| `IT-FLOW-01` | `[G1]` | Integration-level carrier of `E2E-SCN-02`; `tests/integration/choke-02.test.mjs` names `E2E-SCN-02` directly. Gap named. |
| `IT-RCP-04` | `[G5]` | Independent receipt verification exercised by `UT-RCP-01` (`tests/unit/receipts.test.mjs`). Gap named. |
| `IT-RCP-07` | `[G5]` | No other test file names it; negative side still observed in `UT-RCP-02/03/05/06/08`. Gap stays reported. |
| `IT-REV-03` | `[G4]` | Active-accepted behaviour observed in `UT-REV-01` (`tests/unit/revocation.test.mjs`) and offline chain acceptance in `IT-CRY-03` (`tests/integration/cry-03.test.mjs`). Gap named. |
| `IT-REV-05` | `[G4]` | Fail-closed unknown status exercised by `UT-REV-04` (`tests/unit/revocation.test.mjs`) and `UT-REV-08` (`tests/unit/revocation-list.test.mjs`). Gap named. |
| `SEC-LLM-06` | `[G9]` | Claim-scope sentence is documentation only (`docs/threat-model.md`, `docs/evidence/T-025-llm-guard.md`); `[G9]` explicitly marked at declared sinks only. Gap named. |
| `SEC-OBS-03` | `[G7]` | Error-path sanitisation assertions live in `SEC-OBS-01` (`tests/unit/observability.test.mjs`) and `tests/adversarial/adv-model-01.test.mjs`. Gap named. |

Polarity discrepancies (8) between §6.6.4 and §6.8.8: `[G3] IT-MED-01` (declared negative in
§6.6.4, absent from §6.8.8 list); `[G3] UT-DEC-01`; `[G8] IT-MED-01`, `IT-MED-02`, `IT-MED-03`,
`IT-MED-04`, `IT-MED-05`; `[G9] SEC-LLM-05` (listed in §6.8.8 with no §6.6.4 polarity). Each
named in the relevant `[G#]` verdict in `docs/threat-model.md` and in the plan register
paragraph.

Documented gaps also reported by the matrix and kept unchanged: `SEC-13` manual; limits
`[L14]`, `[L16]`, `[L18]`, `[L19]`, `[L20]`, `[L21]`, `[L22]`, `[L23]` are limits, not
guarantees; `[G9]` evidenced only at declared sinks (`[L7]`, `[L13]`).

## Limits check — no new `[L#]` added

`[L1]`–`[L23]` in `docs/threat-model.md` §8 were left intact. No observed Phase 3–4 result
demonstrates a limit not already stated, so no new `[L#]` was added. Reasons per residual
observed:

- Browser/E2E coverage (Chrome 159 only; Firefox/Safari not run; T-031/T-033/T-034) and storage
  guard scope are already `[L9]`/`[L17]` and the two evidence-recorded limits in §8.
- Stateless replay/nonce caches and isolate lifetime (T-032, T-035, T-040), non-idempotent
  writes (`[L21]`) and expiry-bounded reads (`[L16]`) are already stated.
- Revocation list reach/freshness/availability (T-014, T-018, T-032, T-035) is already
  `[L8]`/`[L15]`.
- Redirect residual (T-026, `IT-MED-08`) is already `[L18]`; declared unmediated channels
  (`IT-MED-09`, T-026) are already `[L19]`; session certificate authenticates a key, not a
  person (T-035) is already `[L20]`.
- Inference-proxy abuse control is application-level, D1 Free-tier write cap and provider
  retention are already `[L22]`/`[L12]`; Free-plan CPU/quota is still unmeasured in T-036 and
  already `[L23]`.
- Free-text paraphrase, implicit flows, receipt non-interference and model-context scope
  (T-017, T-025, T-040) are already `[L7]`/`[L13]`.
- Remaining gaps are evidence gaps (unresolved test ids, polarity discrepancies, browser E2E
  outside `pnpm test`, unexecuted benchmark comparison in T-041, manually unrun CI workflow in
  T-042) rather than a newly observed limit on a declared guarantee or cost claim.

## Limitations of this revision

- The verdicts are based on observed passing runs and recorded evidence, not on new
  experiments: T-043 ran only the four required commands above. Browser E2E observations are
  cited from T-031/T-034 evidence records and were not re-executed here; live T-035/T-036
  observations are cited from their evidence records.
- The unresolved test ids and polarity discrepancies remain in the repository's matrix; this
  revision names them next to each affected guarantee rather than inventing a pass for them.
- The benchmark (`T-041`) still reports `no-results-yet` (never fabricated), so no
  baseline-vs-layer comparison result is claimed in this revision.
