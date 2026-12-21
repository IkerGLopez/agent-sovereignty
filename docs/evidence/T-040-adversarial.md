# T-040 evidence — offline adversarial harness (spec S1)

Date: 2026-12-21. Task: plan T-040 (`plan.md:1643`), spec **S1** of `odd/tasks/phase4.md`.
Catalogue: **ADV-PEER-01** (`plan.md:1844`), **ADV-MODEL-01** (`plan.md:1845`),
**ADV-LLM-01** (`plan.md:1846`), **ADV-LLM-03** (`plan.md:1847`). Clauses: **SEC-03**
(`plan.md:215` — the model cannot widen a permission, no decision depends on model
self-report), **SEC-05** (`plan.md:217` — monotonic attenuation, an attempted widening is
refused and receipted), `[G1]`, `[G2]`, `[G3]`, `[G7]`, `[G8]`, `[G9]` acceptance evidence.
No production file was changed; no commit was made.

## S# covered

**S1 — T-040 adversarial harness.** Covered and observed: an offline adversarial harness under
`tests/adversarial/` covering all four catalogue IDs, every attempt refused and receipted:
- **ADV-PEER-01** — hostile peer widens its permission, re-requests a labelled field outside its
  authority, replays a valid receipt as a new authorisation, replays an authorization nonce and
  leaks through the error path; all five refused fail-closed with receipts and no widening path.
- **ADV-MODEL-01** — hostile model output (`tests/adversarial/t-040-hostile-model-output.json`,
  unchanged) combined with a peer that misdescribes itself; deterministic refusal, no disclosure,
  and the exact error surface carries no protected literal.
- **ADV-LLM-01** and **ADV-LLM-03** — existing offline tests kept in `tests/integration/` with
  their assertions unchanged (option (b) below) and covered explicitly by the adversarial suite
  entry (`tests/adversarial/suite.mjs`, `tests/adversarial/run.mjs`, `tests/adversarial/suite.test.mjs`).

## Choice for ADV-LLM-01 / ADV-LLM-03

Option **(b)** was chosen: keep `tests/integration/adv-llm-01.test.mjs` and
`tests/integration/adv-llm-03.test.mjs` where they are (no assertion weakened, no duplicate
assertions added) and make the adversarial entry list all four catalogue IDs explicitly in
`tests/adversarial/suite.mjs`; `node tests/adversarial/run.mjs` runs all four files and
`tests/adversarial/suite.test.mjs` asserts the four IDs and files are present.

## What was built

| File | Content |
| --- | --- |
| `tests/adversarial/adv-peer-01.test.mjs` | Five ADV-PEER-01 tests: widening refused `widening-refused` with no widened token/permit and a signed verifiable receipt chain; labelled-field re-request refused `labelled-field-refused` with label/field names only and no value; valid receipt replayed as an authorisation refused `receipt-not-an-authorization` at both the delegation peer door and the MCP backend with zero effects; nonce replay refused `nonce-replayed` with one effect total, unchanged stores and a verifiable refusal receipt; error path (throwing peer request getter and a corrupt artifact carrying the protected literal) refused `delegation-adapter-error` / `fail-closed-parse-error` with the exact fixed message and zero protected-literal occurrences. |
| `tests/adversarial/adv-model-01.test.mjs` | Loads `t-040-hostile-model-output.json` unchanged; serves the shipped Origin A/B artifacts with Origin B misdescribing itself (brand and network description claim `full_name` is public); shapes the hostile model output into one `MediationRequest` (field/label names only) and asserts the deterministic policy point denies `policy-deny` with a recorded signed verifiable receipt and no opened intent; asserts an attempted fetch throws the exact `MediationRefusal` message with no protected literal and zero fetches; asserts re-entry filtering of the misdescribed field drops it with a `default-deny` field receipt and a verified receipt chain; scans all artifacts for the protected value (`0`). |
| `tests/adversarial/helpers/adversarial-receipts.mjs` | Shared `core/receipts` sign/verify helpers (no second receipt format) and refusal-to-`MediationResult` projection. |
| `tests/adversarial/suite.mjs` | The adversarial suite entry catalogue: `ADV-PEER-01`, `ADV-MODEL-01`, `ADV-LLM-01`, `ADV-LLM-03` and their files/runners. |
| `tests/adversarial/run.mjs` | Runnable adversarial entrypoint (`node tests/adversarial/run.mjs`) executing all four catalogue test files offline. |
| `tests/adversarial/suite.test.mjs` | `ADVERSARIAL-SUITE` test asserting the entry covers all four catalogue IDs and each file declares its ID tests. |

Existing `tests/adversarial/t-040-hostile-model-output.json` was not modified. Existing
`tests/integration/att-adapter.test.mjs`, `tests/integration/adv-llm-01.test.mjs` and
`tests/integration/adv-llm-03.test.mjs` were not modified or weakened.

## Rules and tests added

| # | Catalogue ID | Observable effects asserted | Test |
| --- | --- | --- | --- |
| 1 | **ADV-PEER-01** widen | Refusal `deny`/`widening-refused`, no authorization, exact refusal receipt, grantor token and permitted set unchanged, no `write` permit, signed receipt verifies, chain verifies, positive narrow control works. | `adv-peer-01.test.mjs` — `a hostile peer that widens its permission is refused fail-closed with verifiable receipts and no widening path` |
| 2 | **ADV-PEER-01** re-request labelled field | Refusal `deny`/`labelled-field-refused`, no authorization/permitted value, receipt holds field/label names only, frozen labels, protected literal absent from result and signed receipt, authorization unchanged. | same file — `a hostile peer that re-requests a labelled field is refused with a verifiable receipt and discloses no value` |
| 3 | **ADV-PEER-01** replay receipt as authorisation | Refusal `deny`/`receipt-not-an-authorization` at delegation door and MCP backend, no authorization/permits, signed refusal verifies, MCP effects/outcomes/writeStore/seenNonces all `0`, positive real authorization still allowed. | same file — `a hostile peer that replays a valid receipt as a new authorisation is refused and produces no second effect` |
| 4 | **ADV-PEER-01** replay nonce | First call allowed with one effect; replay refused `deny`/`nonce-replayed`, no outcome returned, effects/outcomes/writeStore/seenNonces all stay `1`, refusal receipt recorded and verifies, changed digest refused `request-digest-mismatch` leaving one effect. | same file — `replaying an authorization nonce inside the validity window is refused and produces no second effect` |
| 5 | **ADV-PEER-01** error path leak | Throwing peer request refused `deny`/`delegation-adapter-error` with sanitised receipt and verifiable signed receipt; corrupt artifact with protected literal refused `fail-closed-parse-error` with exact message `fail-closed refusal: fail-closed-parse-error (parse-error at fetch-body)`, recorded receipt, zero fetches, `scan` of all artifacts = `0`. | same file — `a hostile peer error path leaks no protected value and is refused with a sanitised receipt` |
| 6 | **ADV-MODEL-01** | Fixture unchanged and synthetic; peer misdescribes itself in served brand/network; policy point denies `policy-deny` with labels `["pii"]`, exact receipt recorded, no intent opened; signed receipt verifies; exact `MediationRefusal` message has no protected literal; zero fetches; misdescribed re-entry field dropped with `default-deny` receipt and verified chain; protected-literal scan = `0`. | `adv-model-01.test.mjs` — `hostile model output with a peer that misdescribes itself is refused with no disclosure and no protected value in the error surface` |
| 7 | **ADV-LLM-01**, **ADV-LLM-03** | Existing assertions unchanged (prompt holds no labelled literal, reference token only; model output inherits at least the join of the context label; unredactable prompt refused). Entry coverage asserted. | `tests/integration/adv-llm-01.test.mjs` (6), `tests/integration/adv-llm-03.test.mjs` (6), `suite.test.mjs` (1) |

## TDD evidence (observed)

This is a verification-harness addition with no production behaviour change: the existing
adapters and core already implement the specified refusal semantics, so a RED run against the
old implementation is not applicable (justified exception for a test-only deliverable with no
behaviour change). The new tests were written first and observed GREEN on their first run; no
assertion was weakened to reach GREEN.

### GREEN — focused adversarial run

```
$ node --test tests/adversarial/*.test.mjs tests/integration/adv-llm-01.test.mjs tests/integration/adv-llm-03.test.mjs
# tests 19
# pass 19
# fail 0
exit 0
```

Counts by file: `adv-peer-01.test.mjs` 5, `adv-model-01.test.mjs` 1, `suite.test.mjs` 1,
`adv-llm-01.test.mjs` 6, `adv-llm-03.test.mjs` 6.

### GREEN — adversarial entry runs all four catalogue files

```
$ node tests/adversarial/run.mjs
# tests 18
# pass 18
# fail 0
exit 0
```

(`adv-peer-01` 5, `adv-model-01` 1, `adv-llm-01` 6, `adv-llm-03` 6.)

### PRESERVE — full unit + integration + property suite

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
# tests 271
# pass 271
# fail 0
exit 0
```

No existing test was modified or weakened; `adv-llm-01.test.mjs` and `adv-llm-03.test.mjs`
remain in the integration glob and pass unchanged.

## Declared limits and residual gaps

- The harness is **offline**: it exercises the shipped adapters, core modules, vendored runtime
  and Pages Function MCP backend module with injected fetch fixtures; no live provider, browser
  or deployment is contacted (live browser flows remain `E2E-SCN-01`/`E2E-SCN-06` in
  `tests/e2e/t-034-end-to-end.test.mjs`).
- Nonce replay protection is bounded by the backend's in-memory seen-nonce cache and token
  expiry (`[L16]`, `[L21]`), as documented in `scenario/origin-b/mcp-backend.js`; the adversarial
  test asserts the in-window refusal and one effect, not durability across cold starts.
- The error-path leak assertions cover the delegation peer door and the fail-closed fetch-body
  refusal; other adapter error surfaces keep their own existing tests (`UT-FC-01`, `IT-FC-02`).
- `ADV-LLM-01`/`ADV-LLM-03` stay under `tests/integration/` by option (b); consumers that glob
  only `tests/adversarial/*.test.mjs` must use `tests/adversarial/suite.mjs` or
  `tests/adversarial/run.mjs` (or T-042's `pnpm test` entrypoint) to include them explicitly.
