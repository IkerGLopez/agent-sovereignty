# T-010 — Label lattice (`core/labels`), spec S1

Date: 2026-12-16. Task: plan T-010, spec **S1** of `odd/tasks/phase1.md`. Contracts:
`docs/contracts.md` row `Label` and invariants **INV-1** (join associative, commutative, idempotent)
and **INV-2** (a derived label is ≥ the join of its contributors); typedefs `Label` and
`LabelOperations` in `core/contracts.js:34-43`.

## Task

Implement `core/labels` — the label lattice — in plain JavaScript (pure ESM, zero imports, no
dependency), test-first, with the property tests `PT-LABEL-01…04` from the catalogue
(`plan.md:1888`).

## Files

| File | Content |
| --- | --- |
| `core/labels/index.js` | The lattice module: `EMPTY`, `label`, `join`, `meet`, `leq`, `equals`, `compare`, `labelOf`. Pure ESM, zero imports, no I/O, no clock, no randomness, no mutation of inputs. |
| `tests/property/labels.test.mjs` | `node:test` + `node:assert/strict` property tests, deterministic generator, `PT-LABEL-01…04` plus the error contract of `label()` and `compare`. |
| `docs/evidence/T-010-labels.md` | This evidence file. |

No other file was changed; no dependency was added or modified (`[D5]`); no commit was made.

## Exported API (`core/labels/index.js`)

- `EMPTY` — frozen empty label `{ names: [] }`, names frozen too.
- `label(names)` — normalise an iterable of name strings into a frozen label (dedupe, sorted by
  code-unit order). Throws `TypeError` on `null`/`undefined`, on a non-iterable, on a bare string
  (a string is a name, not a collection of names) and on any non-string name.
- `join(a, b)` — union of names (lattice join, the least upper bound).
- `meet(a, b)` — intersection of names (lattice meet).
- `leq(a, b)` — true iff every name of `a` is in `b`.
- `equals(a, b)` — true iff the same name set.
- `compare(a, b)` — `"less"` | `"equal"` | `"greater"` | `"incomparable"`, derived from `leq`/`equals`.
- `labelOf(value, fieldName)` — conservative derived label: walks arrays and plain-object values and
  joins every contributor entry that is itself a label or carries `names`/`labels` as a string array.
  Values with no labelled contributor yield `EMPTY`; `fieldName` is context and never drops a
  contributor; cycles are safe (each object visited once).

## Property generator

A seeded xorshift32 generator written inside the test file (`makeRng(seed)`, seed `0x1abe1101` plus a
fixed offset per property) — no `Math.random`, no dependency, fully reproducible. Each property runs
`CASES = 200` generated cases over the name alphabet
`["pii", "secret", "public", "internal", "restricted", "audit"]`.

- `randomLabel(rng)` draws 0…4 names from the alphabet, duplicates included, and normalises via
  `label()` — dedupe and sorting are therefore exercised by every property.
- `randomValueWithContributors(rng)` builds a field-shaped value (scalars, arrays, plain objects up
  to depth 3) together with the list of contributor labels embedded in it as label objects,
  `{ names: [...] }` and `{ labels: [...] }` entries; `fieldName` is drawn from
  `["email", "ssn", "note", "payload", "record", "value"]`.

## Commands and observed output

Working directory: repository root. Runner: Node 22.23.1, built-in `node:test`.

### RED — before `core/labels/index.js` existed

```
$ node --test tests/property/labels.test.mjs
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../core/labels/index.js' imported from
  '.../tests/property/labels.test.mjs'
# tests 1
# pass 0
# fail 1
exit code 1
```

### GREEN — after implementing `core/labels/index.js`

```
$ node --test tests/property/labels.test.mjs
# Subtest: PT-LABEL-01 join and meet are associative            ok
# Subtest: PT-LABEL-02 join and meet are commutative            ok
# Subtest: PT-LABEL-03 join and meet are idempotent             ok
# Subtest: PT-LABEL-03 lattice coherence: order, bounds and least upper bound   ok
# Subtest: PT-LABEL-04 a derived label is >= the join of its contributors       ok
# Subtest: label() rejects non-string names, null/undefined input and non-iterable input  ok
# Subtest: label() normalises: dedupe, sort, frozen, no input mutation          ok
# Subtest: compare reports less, greater, equal and incomparable                ok
# Subtest: labelOf of a value with no labelled contributor is EMPTY...          ok
1..9
# tests 9
# pass 9
# fail 0
exit code 0
```

## Spec and test coverage

| Item | Status | Where |
| --- | --- | --- |
| **S1** — label algebra: join, meet, propagation, label comparison; `core/labels` with the label lattice | covered | `core/labels/index.js` |
| `PT-LABEL-01` — `join`/`meet` associative | covered (200 cases each) | `tests/property/labels.test.mjs` |
| `PT-LABEL-02` — `join`/`meet` commutative | covered (200 cases) | `tests/property/labels.test.mjs` |
| `PT-LABEL-03` — idempotence plus lattice coherence (order, bounds, join as least upper bound) | covered (200 cases) | `tests/property/labels.test.mjs` |
| `PT-LABEL-04` — derived label ≥ join of its contributors, every contributor name present | covered (200 cases, INV-2) | `tests/property/labels.test.mjs` |
| INV-1 — join associative, commutative, idempotent | covered | `PT-LABEL-01…03` |
| INV-2 — derived label ≥ join of contributors | covered | `PT-LABEL-04` |
| Error contract of `label()` | covered — non-string name, `null`, `undefined`, non-iterable | `tests/property/labels.test.mjs` |
| `compare` — one positive, one negative, one incomparable pair | covered | `tests/property/labels.test.mjs` |

## Limits

- Label names are **opaque strings**: the module gives them no semantics beyond the lattice order.
  There is no hierarchy, no implied relation between names, no label value and no sensitivity scale —
  `["pii"] ≤ ["pii", "secret"]` is set inclusion, nothing more. Policy semantics arrive with S2.
- `labelOf` is deliberately conservative (it never drops a contributor) and therefore over-approximates:
  an object that happens to carry a `names` or `labels` string-array field is treated as a label
  contributor, and traversal is unrestricted in depth. Over-approximation is the safe direction for
  INV-2; precise propagation is T-017's concern.
- `labelOf` accepts `fieldName` but does not use it to filter: per S1 the declaring field context may
  never drop a contributor's label.
- Ordering is UTF-16 code-unit order (locale independent); `meet`/`join` allocate a new frozen label
  rather than mutating inputs, so identity is not preserved (compare with `equals`, not `===`).
- No I/O, clock or randomness is used, so no other test class (unit/contract/integration) applies.
