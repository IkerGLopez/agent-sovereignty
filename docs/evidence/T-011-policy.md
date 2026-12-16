# T-011 — `core/policy` synchronous deterministic `mediate()`, spec S2

Date: 2026-12-16. Task: plan T-011, spec **S2** of `odd/tasks/phase1.md`. Contracts: `docs/contracts.md` rows `PolicyDecision`, `MediationRequest`, `MediationResult`; invariants **INV-3** (one of five, never `undefined`), **INV-4** (deny by default), **INV-5** (attributable intent, label names only), **INV-6** (pure/total/synchronous/deterministic), **INV-7** (`RCP-01`).

## Files (no other file changed; no dependency added, `[D5]`; no commit)

- `core/policy/index.js` — `mediate(policy, request, context)`, frozen `REASON_CODES`, shape in the header comment. Pure ESM importing only `DECISIONS` (`core/contracts.js`) and `EMPTY`, `label`, `join`, `leq` (`core/labels/index.js`); no I/O, clock, randomness, module-level mutable state or input mutation. Extra exports: `POLICY_VERSION`, `DEFAULT_REASON_CODE_BY_DECISION`, `MATCHER_FIELDS`.
- `tests/unit/policy.test.mjs` — `node:test` + `node:assert/strict`, table-driven: `UT-DEC-01/02/04`, `UT-POL-01/02`, the INV-7 signer case, `REASON_CODES` frozen.
- `docs/evidence/T-011-policy.md` — this evidence file.

## Policy shape as frozen

`policy = { version: 1, rules: [rule, ...] }` — those two keys only (any other top-level key is unparsable). `rule = { match?, decision, reasonCode?, redactFields? }`: `match` may constrain `operation`, `destinationOrigin`, `action`, `purpose` (exact `===` string equality) and `labels` (request label names must be a **subset** of these, core/labels `leq`); `decision` is exactly one of `DECISIONS`; `reasonCode` is an optional non-empty override of the decision default; `redactFields` (non-empty string list) is required iff `decision === "redact"` and rejected otherwise. `"*"` is always a literal string or literal field name, never a wildcard or glob; an unknown matcher key is unparsable, so a typo cannot broaden a rule. First matching rule wins; no match → `deny`. Result `{ decision, reasonCode, labelsInvolved, intentId }` (frozen, that key order); `labelsInvolved` = request label names joined with the matched rule's matcher label names through `label()` (sorted, unique, frozen), deny-by-default path = request names only; `intentId` = the request's non-empty string `intentId`, else `""`; `context` is never read.

## Reason codes (`REASON_CODES`, frozen)

`default-deny`, `unparsable-input`, `policy-allow`, `policy-deny`, `policy-redact`, `policy-require-consent`, `policy-require-proof`; per-decision defaults in `DEFAULT_REASON_CODE_BY_DECISION`; a rule's own `reasonCode` replaces the default.

## Commands and observed output (repo root, Node 22.23.1)

```
$ node --test tests/unit/policy.test.mjs          # RED, before core/policy/index.js existed
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../core/policy/index.js'
# tests 1   # pass 0   # fail 1                    exit code 1

$ node --test tests/unit/policy.test.mjs          # GREEN, after implementing core/policy/index.js
ok 1 UT-DEC-01 …, ok 2 REASON_CODES frozen …, ok 3 UT-DEC-02 …, ok 4 UT-POL-01 …,
ok 5 UT-DEC-04 …, ok 6 UT-POL-02 …, ok 7 INV-7 / RCP-01 injected failing signer …
# tests 7   # pass 7   # fail 0                    exit code 0
```

## Spec and test coverage

| Item | Status | Where |
| --- | --- | --- |
| **S2** — `mediate()` returning one of the five, a reason code, the labels involved | covered | `core/policy/index.js` |
| `UT-DEC-01` / CORE-01 — 34-row table (five outcomes + 26 malformed); only the five, never `undefined`; malformed denies | covered | `tests/unit/policy.test.mjs` |
| `UT-DEC-02` / CORE-03 — byte-identical `JSON.stringify` over 25 repeats, cache-busted fresh import, inputs unmutated | covered | `tests/unit/policy.test.mjs` |
| `UT-POL-01` / CORE-09 — empty policy denies all; a labelled field outside an allow rule denies | covered | `tests/unit/policy.test.mjs` |
| `UT-DEC-04` — repeated evaluation and label-permutation invariance; declaration order decides | covered | `tests/unit/policy.test.mjs` |
| `UT-POL-02` — unmatched denies, empty policy denies all, `"*"` literal | covered | `tests/unit/policy.test.mjs` |
| INV-3, INV-4, INV-5, INV-6, INV-7 (`RCP-01` signer case) | covered | `tests/unit/policy.test.mjs` |

## Limits

- `redactFields` is validated but not echoed: the result carries the four `MediationResult` fields only, so applying a redaction reads the matched rule from the policy (T-017).
- Rules are not aggregated: the first match wins and no later rule subtracts from it.
- Request fields no matcher inspects are not validated (they only fail to match); `labels` is a name list, so a value object or non-string there is `unparsable-input` → `deny`.
- The outer try/catch keeps the function total; a hostile getter/proxy reaches it and yields `intentId: ""`.
- Receipt signing, consent hooks and the T-019 write gate are outside this function.
