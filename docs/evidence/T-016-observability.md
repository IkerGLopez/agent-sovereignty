# T-016 — `core/observability` redaction-safe observability model, spec S7

Date: 2026-12-16. Task: plan T-016, spec **S7** of `odd/tasks/phase1.md`. Contracts: `docs/contracts.md` row `Observability` (`record(event, labels) -> sanitisedRecord`), **INV-13** (output contains label names only). Catalogue: `SEC-OBS-01` / SEC-09 (plan.md:221).

## Files (no other file changed; no dependency added, `[D5]`; no commit)
- `core/observability/index.js` — pure ESM, zero external dependencies; imports only `DECISIONS` (`core/contracts.js`) and `label()` (`core/labels/index.js`). Exports `record(event, labels, options?)`, `sanitize(candidate)`, `scan(artifacts, values)`, `SanitisationError`, `SANITISATION_ERROR_NAME`, `ALLOWED_FIELDS`, `SCALAR_FIELDS`, `RECORD_KINDS`, `OBSERVABILITY_REASON_CODES` (frozen).
- `tests/unit/observability.test.mjs` — `node:test` + `node:assert/strict`, 5 tests.
- `docs/evidence/T-016-observability.md` — this evidence file.

## Allow-list (frozen, `ALLOWED_FIELDS`) and sanitizer rule
`kind` (required, non-empty token), `labels` (required label NAME list, normalised through `core/labels` `label()`: sorted, unique, frozen), plus at most `SCALAR_FIELDS` = `decision` (one of `DECISIONS`), `reasonCode` (token), `intentId` (token), `recordedAt` (ISO-8601 timestamp). Nothing else; `record()` keeps every name from the `labels` argument, `event.labels` and `event.labelsInvolved` (INV-2).
`sanitize(candidate)` returns the frozen record or throws `SanitisationError` (`name: "SanitisationError"`, `reasonCode` in `OBSERVABILITY_REASON_CODES` = `not-an-object`, `unknown-field`, `missing-kind`, `invalid-kind`, `invalid-labels`, `non-string-label`, `nested-value`, `injected-content`, `invalid-scalar`). Fail-closed on: any field outside the allow-list; a nested object/array where a scalar is allowed; a non-string label entry; a value looking like injected content (free text/whitespace, `key=value`, email, date-like, long digit run, control chars, punctuation outside `[A-Za-z0-9_.-]`); an empty/malformed scalar; symbol keys. Nothing is truncated or "cleaned"; the error message names the field and reason code only, never the offending value. `scan(artifacts, values)` counts protected-value occurrences across records/logs/traces/receipts/error strings; clean = `0`.

## Commands and observed output (repo root, Node 22.23.1)

```
$ node --test tests/unit/observability.test.mjs     # RED, before core/observability/index.js existed
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../core/observability/index.js'
# tests 1   # pass 0   # fail 1                     exit code 1

$ node --test tests/unit/observability.test.mjs     # GREEN, after implementing core/observability/index.js
ok 1 SEC-OBS-01 clean …, ok 2 deliberate value injection … (one case per kind),
ok 3 allow-listed scalars survive …, ok 4 record() deterministic …, ok 5 scan() 0/positive …
# tests 5   # pass 5   # fail 0                     exit code 0
```

## Spec and test coverage

| Item | Status | Where |
| --- | --- | --- |
| **S7** — `core/observability` emitting label names only; INV-13 | covered | `core/observability/index.js` |
| `SEC-OBS-01` / SEC-09 — records from five mediation decisions plus ad-hoc log/trace/receipt/error; `scan()` of postcode/DOB/email returns 0; label names present as names | covered | test 1 |
| Deliberate value injection fails the sanitizer: payload field, nested object, label value where a name belongs, free text (plus builder path) | covered | test 2 |
| Allow-listed scalars survive; unknown scalars rejected, not dropped; deterministic builder | covered | tests 3, 4 |
| `scan()` leak-scan helper (0 clean / positive on leak) | covered | test 5 |

## Limits
- The injected-content detector is a deterministic heuristic over the token charset, not a semantic classifier: a value crafted to look exactly like a label name (e.g. a letter-only surname) is indistinguishable from a name. Enforcement also rests on callers never placing a protected value where a name belongs, and on `scan()`.
- `recordedAt` is validated as an ISO-8601 timestamp but never generated here (no clock in core); the caller supplies it. DOM (`SEC-OBS-02`), error-path (`SEC-OBS-03`), receipt (`T-015`) and vault/model-context (`T-017`) sinks are separate tasks.
