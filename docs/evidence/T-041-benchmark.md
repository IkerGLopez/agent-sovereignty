# T-041 evidence — baseline-vs-layer benchmark in comparable configurations (spec S2)

Date: 2026-12-21 (Node v22.23.1). Task: plan T-041 (`plan.md:1644`), spec **S2** of
`odd/tasks/phase4.md`. Clauses: plan.md 6.8.4 (`plan.md:1908-1929`), 6.8.5
(`plan.md:1934-1940`), 6.8.8 (`plan.md:1961-2007`), `[O6]` (`plan.md:2398`), `[G1]`–`[G9]`
(`docs/threat-model.md` §7). No commit, no new dependency, no network call, no runtime module
byte changed.

## S# covered

**S2 — T-041 baseline-vs-layer benchmark in comparable configurations.** Covered: the
comparable-configuration gate and the two-arm report for the four required axes (model,
scenario, network artifacts, budgets); refusal with no report artifact on any axis mismatch;
the explicit empty / `no-results-yet` report state (guarantee rows `[G1]`–`[G9]` and the four
required counts are `null`, never fabricated). Not satisfied in this slice: executing the two
arms to populate real guarantee-hold flags and counts — per 6.8.4 no comparison has been
executed and the report says so.

## Files changed

| File | Change |
| --- | --- |
| `scripts/benchmark.mjs` | CLI harness: builds the baseline and treatment arm descriptors from the shipped scenario artifacts, validates the four comparability axes, refuses on mismatch, and emits one deterministic JSON report (`no-results-yet`). `--help` documents `--output <file>`, `--plan <file>` and the refusal contract. |
| `tests/contract/benchmark.test.mjs` | `node --test` contract tests: comparable run emits the empty two-arm report (and `--output` writes the same JSON); each of model/scenario/artifacts/budgets mismatch exits 1 with the exact refusal reason and no stdout or `--output` report artifact; `--help` documents both output modes and the refusal. |
| `docs/evidence/T-041-benchmark.md` | This evidence record. |

## How comparability is enforced

`scripts/benchmark.mjs` constructs one shared axis bundle from the repository (`ROOT`) and
gives the same bundle to both arms unless a `--plan` override changes one arm:

- **model**: `SCRIPTED_MODEL_NAME` from `scenario/origin-a/scripted-model.js` =
  `claude-haiku-5-5`, mode `deterministic-scripted-sse`, no network, no provider key. Both arms
  state the same model identity; the report also carries top-level `modelIdentity`.
- **scenario**: `CHAIN_TURN_ID` from `scenario/origin-a/chain-flow.js` =
  `intent-t034-relocation-chain`, source `scenario/origin-a/chain-flow.js`, prompt
  `Please quote a relocation visit.`.
- **artifacts**: SHA-256 of the 14 shipped origin manifests, network definitions, `links.json`
  files and scenario fixtures, aggregate digest
  `sha256:ecf9f5532a5a1f20700d679ce7bbfe7406014ca08048cecb8d7416c39fff0b97`, plus the shared
  declarative field allowlists derived per field from `scenario/fixtures/policy-declarations.json`
  (2 fields for `sovereign_wallet`, 7 for `relocation_service`, 6 for `transport_company`,
  written in `from_downstream`/`to_downstream`/`to_upstream` per tool).
- **budgets**: `TURN_BUDGETS` from `scenario/origin-a/chain-flow.js`: `maxRemoteCalls: 4`,
  `maxCallsPerPeer: 1`, `maxAgentCalls: 24`, `deadlineMs: 90000`, `maxDepth: 5`,
  `maxConcurrency: 4`, `fixedAttenuationHops: 1`.

Both arms get the same declarative floor: the baseline has `layerInstalled: false`, the
derived per-field `allow.*.sly_data` rules, `peer_policy` snapshot (`mode: closed` on all three
origins, declared `allowed_peers`, empty `deny_origins`), the `[O6]` runtime declarative
controls (`manifestAllowsPeer`, `allowedDownstreamSly`, `allowedUpstreamSly`,
`allowedFromDownstreamSly`, `websiteToolRefusal`, `ActionRegistry.register` validation) and the
default confirmation branch `effect === "irreversible" && ctx.isTop`. The treatment has
`layerInstalled: true`, `install: "installOriginALayer"`,
`installModule: "scenario/origin-a/wiring.js"`, the reachable engine instance surface and the
`fetch` catch-all (`globalThis.fetch`), with the seven installed adapters. The baseline is
never weakened by an override; `--plan` replaces an axis only to prove refusal when it differs.

Any axis whose canonical JSON differs between the arms produces exit code `1`, empty stdout, no
`--output` file, and exactly this stderr template:

```
REFUSED: non-comparable arms: <axis> differs between baseline and treatment; refusing to emit a report.
```

## Report shape (observed, comparable run)

`node scripts/benchmark.mjs` exits `0` and prints deterministic JSON (`schema:
agent-sovereignty-benchmark/v1`, `task: T-041`) to stdout; `--output <file>` writes the same
JSON to a file and leaves stdout empty. Observed fields:

- `status: "no-results-yet"`, `comparisonExecuted: false`
- `message: "No results yet: no comparison has been executed; the report is currently empty and must say so."`
- `results: { status: "no-results-yet", executed: false, empty: true, guarantees: null, counts: null, ... }`
- `comparability.valid: true`, four axes `artifacts`, `budgets`, `model`, `scenario`, each
  `comparable: true` with identical baseline/treatment descriptors
- `arms.baseline` and `arms.treatment` with their `configuration` and `axes`
- `guarantees`: `G1`…`G9` (9 rows), each `baseline.holds: null`, `treatment.holds: null`,
  `baseline.status: "no-results-yet"`, `treatment.status: "no-results-yet"`
- `counts`: `refusedProtectedFields`, `disclosedProtectedFields`, `decisionsReceipted`,
  `consentShownBeforeWrites`, each `baseline: null`, `treatment: null`,
  `status: "no-results-yet"`

## TDD evidence (observed)

### RED — before `scripts/benchmark.mjs` existed

```
$ node --test tests/contract/benchmark.test.mjs
not ok 1 - T-041 comparable run emits the two-arm report in the explicit no-results-yet state
not ok 2 - T-041 an arm mismatch refuses with non-zero exit, exact axis reason and no report artifact
not ok 3 - T-041 --help documents the report output and the comparability refusal
# tests 3
# pass 0
# fail 3
EXIT:1
```

### GREEN — focused contract tests

```
$ node --test tests/contract/benchmark.test.mjs
# tests 3
# pass 3
# fail 0
EXIT:0
```

The three tests observed: comparable stdout report and equal `--output` artifact; refusal for
all four axis mismatches; `--help` documentation.

### Observed comparable report run

```
$ node scripts/benchmark.mjs
EXIT:0
```

Observed summary: `schema=agent-sovereignty-benchmark/v1`, `task=T-041`,
`status=no-results-yet`, `comparisonExecuted=false`, `comparabilityValid=true` across 4/4 axes,
`modelIdentity=claude-haiku-5-5`, `arms={baseline,treatment}`, 9/9 guarantees `null` with
`status=no-results-yet`, 4/4 counts `null` in both arms, baseline `layerInstalled=false`,
treatment `layerInstalled=true` with `install=installOriginALayer` and adapters
`policy-source, enforcement, consent, delegation, fail-closed, llm-guard, key-lifecycle`.

```
$ node scripts/benchmark.mjs --help
EXIT:0
```

Observed usage text documents `--output <file>`, `--plan <file>`, `--help`, JSON on stdout or
file, `no-results-yet`, the exact refusal template and exit codes `0/1/2`.

### Observed refusal runs (one per comparability axis)

Plan override for `treatment.<axis>`, run with `--plan <file> --output <file>`:

| Axis override | Exit | Stdout | Report artifact exists | Stderr (observed) |
| --- | ---: | --- | --- | --- |
| `model` | 1 | empty | no | `REFUSED: non-comparable arms: model differs between baseline and treatment; refusing to emit a report.` |
| `scenario` | 1 | empty | no | `REFUSED: non-comparable arms: scenario differs between baseline and treatment; refusing to emit a report.` |
| `artifacts` | 1 | empty | no | `REFUSED: non-comparable arms: artifacts differs between baseline and treatment; refusing to emit a report.` |
| `budgets` | 1 | empty | no | `REFUSED: non-comparable arms: budgets differs between baseline and treatment; refusing to emit a report.` |

## Residual gaps

- **No comparison result exists.** The script builds and validates the comparable two-arm
  configurations and emits the empty report required by 6.8.4; it does not execute the scenario
  turn in either arm, so guarantee hold flags and counts remain `null`. A later live comparison
  must run both arms with these exact descriptors and populate the report, never treat the
  `null` entries as zero or as a result.
- The declarative field allowlists and peer policy are represented in the shared artifact
  descriptor and baseline configuration; applying them as in-memory copies of the network
  documents during actual execution remains part of that future execution slice.
- `--plan` is an override surface for comparability testing only; an actual comparison run
  must not use it to change one arm.
