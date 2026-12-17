# T-030 evidence — scenario fixtures and per-field declarations (`scenario/fixtures`), spec S1

Date: 2026-12-17. Task: plan T-030 (`plan.md:1623`), spec **S1** of `odd/tasks/phase3.md`.
Domain decision `[P5]` (`plan.md:2153`, `plan.md:2298-2307`, **approved**: relocation, synthetic
data only). Constitution.md v1.1 (§2.II core does not know the demo; §2.V fail-closed; §2.VI
observability never discloses a labelled value). No commit, no push, no dependency added or
modified. No file of `vendor/**`, `scenario/*/runtime/**`, `adapters/**`, `core/**`, `links.json`,
`*.hocon` or `*.network.json` was touched. No `agent-manifest.json` was changed: the declarations
this task owes live entirely under `scenario/fixtures`, so the published artifacts, their
policies and the 42 conformance checks stayed byte-identical.

## Files

| File | Content |
| --- | --- |
| `scenario/fixtures/manifest.json` | Fixture index: `version: 1`, `synthetic: true`, `personal_data: false`, `domain: "relocation"`, the label vocabulary `["public","internal","pii"]`, `policyKey: "sovereign_policy"`, the reserved synthetic-space markers, and the four document entries (`originA`, `originB`, `originC`, `policy`). |
| `scenario/fixtures/origin-a-wallet.json` | Origin A (`sovereign_wallet`, `http://localhost:8181`) wallet: 12 fields, each with `id`, declared `label` names, a synthetic `value` and `synthetic: true` (8 `pii`, 2 `internal`, 2 `public`). |
| `scenario/fixtures/origin-b-relocation.json` | Origin B (`relocation_service`, `http://localhost:8082`): 8 published relocation fields with per-field labels, the 4 wallet fields it `requests`, and the attenuated subset (2 fields) it `forwards` onward to origin C. |
| `scenario/fixtures/origin-c-transport.json` | Origin C (`transport_company`, `http://localhost:8083`): 7 transport/quote fields with per-field labels (6 `public`, 1 `internal`). |
| `scenario/fixtures/policy-declarations.json` | Per-field policy declarations for the three origins: per origin, per field, the mediation request shape (`action`, `purpose`, destination) and the exact `decision` and `reasonCode` the origin's declared `sovereign_policy` returns; origin B's `forwards` decisions and origin C's per-label `onward` decisions. Label names only — no field value. |
| `scenario/fixtures/index.js` | Environment-agnostic ESM declaration index (`FIXTURES_VERSION`, `MANIFEST_FILE`, `POLICY_KEY`, frozen `DOCUMENT_FILES`, `fixtureUrl`). No `node:` import, no `fs`, no `process`, no `require`, no I/O, no clock. |
| `tests/unit/t-030-scenario-fixtures.test.mjs` | 10 deterministic `node:test` rules over the fixtures (see below). |
| `docs/evidence/T-030-scenario-fixtures.md` | This evidence file. |

## Rules and tests added (one test per rule)

| # | Rule | Test |
| --- | --- | --- |
| 1 | The fixture manifest is version 1, synthetic-only, declares `personal_data: false` and lists every document; every listed document parses with version 1 and `synthetic: true`; each origin document names its manifest network and origin. | `the fixture manifest is version 1, synthetic-only, and lists every declaration document` |
| 2 | **Labels are declared per field** for the three origins: non-empty `label` array of unique sorted names drawn from the declared vocabulary, unique field ids, a value and `synthetic: true` per field. | `labels are declared per field for the three origins from the declared vocabulary` |
| 3 | **No real personal data**: every value lies in the reserved synthetic space (`.invalid` email domain, reserved `+1-555-01xx` phone, `SYNTH-ID-` long-digit tokens, declared markers or an ISO date for `pii` values). | `no real personal data: every declared value lies in the reserved synthetic space` |
| 4 | Fail-closed: an out-of-vocabulary label, a request without an attributable intent (`INV-5`) or an internal label on origin C's route share is denied (`default-deny` / `unparsable-input`). | `fail-closed: an unknown label, an unattributable intent or a share at a leaf origin is denied` |
| 5 | Every field of each origin has exactly one declared `read` decision and it equals what `core/policy.mediate()` returns for the origin's declared manifest policy, with `labelsInvolved` equal to the field's declared label names. | `per-field read declarations match each origin's declared policy` |
| 6 | Every field of each origin has exactly one declared `share` decision; the declared share destinations equal the manifest `allowed_peers`; every decision equals `mediate(manifestPolicy, request)` for each destination; origin C (leaf, no allowed peer) declares no outbound share destination. | `per-field share declarations match each origin's declared policy for every declared destination` |
| 7 | **Attenuation narrows**: origin B requests 4 wallet fields and forwards a non-empty strict subset (2); no forwarded field is `pii`; each forward decision equals `mediate(B policy, share …)`; origin C's onward decision for each forwarded field matches its declared policy (the `public` field is `allow`, the `internal` field is `default-deny` — the declared denied onward flow). | `the attenuation declaration narrows: origin B forwards a strict subset of what it requests, never a pii field` |
| 8 | Origin C declares an onward decision for every label in the vocabulary and each equals `mediate(C policy, share route …)` (`public` allow, `internal` default-deny, `pii` deny). | `origin C's onward label decisions cover the whole vocabulary and match its declared policy` |
| 9 | **Observability never discloses a labelled value** (§2.VI): no `pii`-labelled field value appears in `manifest.json`, `policy-declarations.json` or `index.js`, and no object in the policy declarations carries a `value` key. | `declarations carry label names only: no labelled field value appears in any declaration` |
| 10 | Loadable in browser and Node: `index.js` imports no `node:` specifier, uses no `require`/`process`, is frozen, lists exactly the manifest documents, and every `fixtureUrl(file)` resolves to a readable JSON document version 1. | `the fixture module is environment-agnostic: no Node-only API and every document resolves` |

## Commands and observed output

Working directory: repository root. Runner: Node 22 built-in `node:test`, no dependency.

### Baseline before any change

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
# tests 189
# pass 189
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0
```

### RED — test file present, `scenario/fixtures/` absent

```
$ node --test tests/unit/t-030-scenario-fixtures.test.mjs
not ok … ENOENT: no such file or directory, open '.../scenario/fixtures/manifest.json'
not ok … ENOENT: no such file or directory, open '.../scenario/fixtures/index.js'
# tests 10
# pass 1
# fail 9
exit code 1
```

The one passing test at RED is rule 4 (fail-closed decisions): it exercises the policies already
declared in the three manifests, so it has no fixture-dependent RED of its own.

### GREEN — after the fixture documents and `index.js` were written

One test-side setup defect was fixed on the first GREEN attempt: rule 3 classified the ISO date
`1990-01-01` as phone-shaped; the ISO date is now excluded from the phone-shape branch. No
fixture value was changed to make a test pass.

```
$ node --test tests/unit/t-030-scenario-fixtures.test.mjs
# tests 10
# pass 10
# fail 0
exit code 0
```

### Full suite and conformance after the change

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
# tests 199
# suites 0
# pass 199
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 10877.640036
exit code 0

$ node scripts/conformance.mjs
PASS [SELFTEST] broken manifest (origin-a: front_man mismatch) produced 2 failure(s) in 15 checks
OK: 42/42 checks passed
exit code 0
```

`199 = 189 baseline + 10 new`; `0` failures, `0` skipped. `scenario/fixtures` carries no
`agent-manifest.json`, so `scripts/conformance.mjs`'s site scan skips it and the 42 checks are
unchanged.

### PRESERVE / REFACTOR

No existing command, option, parser or helper was changed: the change adds new files under
`scenario/fixtures/` and one new test file only. The 189 pre-existing tests and the 42
conformance checks pass unchanged, which is the preservation evidence. No differential run
against a base copy was needed because no shared code path was modified.

## Declared limits

- **Not served by the origins yet.** `scenario/fixtures/` sits beside the three site folders, not
  inside `scenario/origin-*/`, so no published page fetches it today. T-031…T-034 decide where
  the documents are hosted or copied; the additive manifest keys (`sovereign_policy`,
  `sovereign_fixtures`-style keys) were deliberately left untouched so the published artifacts and
  their conformance output stay unchanged.
- **The declarations mirror the current manifest policy; they do not change it.** Each per-field
  `decision`/`reasonCode` is what `core/policy.mediate()` returns for the `sovereign_policy` block
  already declared in the corresponding `agent-manifest.json`. The per-origin action vocabularies
  differ in those declared policies (`quote` at A and B, `route` at C, `book` as the write at B),
  so the fixture declares no cross-hop action translation; T-033/T-034 must state which action
  each hop's mediation request names.
- **Origin A's own origin URL is a convention.** `http://localhost:8181` follows the T-023
  delegation harness (`tests/integration/helpers/delegation-harness.mjs:25-27`); the manifests
  declare only peer URLs (`8082`, `8083`).
- **Origin B requests `full_name`, which the declared policy denies sharing.** That is the
  declared negative foundation for `E2E-SCN-02` (a protected labelled field a peer would need but
  that never leaves A), not an inconsistency.
- **The no-real-personal-data check is a deterministic structural scan** (reserved `.invalid`
  email domain, `+1-555-01xx` phone range, `SYNTH-ID-` long-digit tokens, declared synthetic
  markers or an ISO date for `pii` values). It cannot prove the absence of every conceivable
  resemblance to a real person; the human fixture review of checklist item S10 (`plan.md:2454`)
  remains with the owner.
- **No browser run.** The fixtures were read in Node only. Browser loadability is asserted
  structurally: plain JSON documents (fetchable) plus an ESM index with no Node-only API;
  `fixtureUrl` returns an absolute URL resolved from `import.meta.url` in both environments.
- **The fixtures do not name a policy document copy.** `policy-declarations.json` references the
  additive manifest key (`sovereign_policy`) instead of restating the policy rules, so the single
  declared policy stays in the manifests and the tests evaluate it through
  `adapters/policy-source` + `core/policy`.
