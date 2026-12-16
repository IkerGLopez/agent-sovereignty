# T-017 — `core/vault` opaque-reference vault, spec S8
Date: 2026-12-16. Task: plan T-017, spec **S8** of `odd/tasks/phase1.md`. Requirements: `LLM-01`…`LLM-04`, `LLM-06` (`plan.md:431-436`). Contracts: `docs/contracts.md` `Label` (INV-2), `MediationResult` (INV-3…INV-7); threat model `[G9]`/`[L7]`/`[L12]`/`[L13]`.
## Files (no other file changed; no dependency added, `[D5]`; no commit)
- `core/vault/index.js` — pure ESM, imports only `core/labels` and `core/policy`; randomness from `globalThis.crypto.getRandomValues`, no I/O, no clock, no module state, no input mutation.
- `tests/unit/vault.test.mjs` — `node:test` + `node:assert/strict`, 8 tests.
- `docs/evidence/T-017-vault.md` — this file.
## API (`createVault(options?)`; closure-private Map; frozen vault object, methods only)
- `store(value, labels, fieldName?)` → `ref:<base64url-unpadded 128-bit>` (16 random bytes); stored label = `join(declared, labelOf(value, fieldName))` (INV-2).
- `valueOf(ref)` → `{ ref, value, label, fieldName }`: runtime-side only; unknown ref throws `UNKNOWN_REFERENCE`.
- `serialiseContext(refs|entries)` → `[{ ref, field, type, shape }]`: `type`/`shape` derived from the value (depth-capped, cycle-safe), schema and type names only, no value, nested included.
- `minimise(entries, predicate|spec)` → `[{ field, op, value|range?, result, ref?, label }]`: ops `lt/lte/gt/gte/between/eq/neq` plus a function predicate (`op: "predicate"`); `eq`/`neq` refuse an operand equal to the stored value; a spec naming an absent field throws `INVALID_ENTRY`.
- `render(ref, sinkPolicy, sinkRequest, context)` → `{ substituted: true, value, … } | refusal`: runs `mediate(sinkPolicy, request, context)` with the stored label names joined into `request.labels` (conservative; malformed `labels` left malformed so `mediate` denies). Only `decision === "allow"` substitutes; `deny`/`redact`/`require_consent`/`require_proof` return a frozen refusal carrying `decision` and the whole `mediation` result, never the value. Unknown ref → `UNKNOWN_REFERENCE`, `decision: "deny"`; internal failure fails closed.
- `redactHistory(history, options?)` → new history: labelled stored literals and `options.literals` (`{ value, labels }`, labels non-empty) replaced by the reference token (default `mode: "reference"`) or the marker (`mode: "marker"`, `marker`); strings match anywhere, numbers on digit boundaries; unlabelled text untouched.
- `inheritLabel(contextEntries, output)` → Label = `join(context labels, labelOf(output))`, hence ≥ the join of the context labels (INV-2 direction).
- Frozen exports: `VAULT_REASON_CODES` (`vault-unknown-reference`, `vault-invalid-entry`, `vault-sink-refused`), `DEFAULT_REDACTION_MARKER` (`[redacted]`).
## Sink check reuses `core/policy`
`render` calls `mediate(sinkPolicy, request, context)` from `core/policy/index.js`; no rule matching, decision set or deny-by-default logic is re-implemented in `core/vault`. The refusal's `mediation` is the unmodified `MediationResult`; `context` is passed through and `mediate` never reads it (INV-7).
## Commands and observed output (repo root, Node 22)
```
$ node --test tests/unit/vault.test.mjs     # RED, before core/vault/index.js existed
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../core/vault/index.js'
# tests 1   # pass 0   # fail 1               exit code 1
$ node --test tests/unit/vault.test.mjs     # GREEN, after implementing core/vault/index.js
ok 1 UT-LLM-02 …, ok 2 store validates …, ok 3 UT-LLM-04 …, ok 4 render substitutes …,
ok 5 refused value …, ok 6 labelled literal in history …, ok 7 output label …, ok 8 REASON_CODES
# tests 8   # pass 8   # fail 0               exit code 0
```
## Spec and test coverage (all in `tests/unit/vault.test.mjs`)
| Item | Status | Where |
| --- | --- | --- |
| **S8** — reference tokens, render-time substitution after a sink policy check, history redaction, output label join, predicate minimisation | covered | `core/vault/index.js` |
| `UT-LLM-02` / `LLM-02` — serialised context is reference tokens + schema names only, nested literals absent, vault surface exposes no value | covered | tests 1–2 |
| `UT-LLM-04` / `LLM-04` — prompt carries predicate or range, stored value absent; `eq` operand equal to value refused | covered | test 3 |
| Refused value at the sink — `deny`, `redact`, `require_consent`, `require_proof`, empty policy and label-restricted allow each refuse without the value | covered | tests 4–5 |
| `LLM-03` — labelled literal in history redacted (reference token or marker), unlabelled text untouched | covered | test 6 |
| `LLM-03` / INV-2 — output label ≥ join of the context labels, own contributors joined | covered | test 7 |
## Limits
- `[L7]`/`LLM-06`: labels do not track free text; only the declared sinks (`render`, `redactHistory`) are enforced. Residual attacks `[L13]`: inference from predicate operands or field names, covert signalling by placeholder or ref choice, history accumulation.
- Booleans and `null` are not redacted in history; numbers match on digit boundaries; string matching is conservative substring replacement.
- The vault keeps the caller's value by reference without cloning or freezing it; `valueOf` is runtime-side and must not be wired into the model context path.
- `redactHistory` expects plain data; other object kinds are copied as plain objects.
