# T-027 evidence — concurrency state snapshot, spec S8

Date: 2026-12-16. Task: plan T-027 (`plan.md:1601`), spec **S8** of `odd/tasks/phase2.md`.
Branch: `feat/phase2-adapters` (T-021 at `625c8ed`, T-022 at `6bd695b`, T-026 at `c1ef6bf`
committed). No commit, no push, no dependency added or modified (`[D5]`). No runtime module byte
edited (`[D3]`); `vendor/runtime/**` and `scenario/*/runtime/**` untouched.

Clause: **MED-07** (`plan.md:459`). Acceptance: **IT-MED-07** (`plan.md:1854`).
Simplification **S-v** applied: the "two concurrent turns competing for the remote budget" case is
dropped because that counter is the runtime's own (`runner.js:67-77`) and the layer adds no remote
call (`NFR-09`); the runtime turn in the test proves the budget is spent once without any layer
code touching it.

## What was built

### One immutable state snapshot (`adapters/enforcement/state.js`)

`installEnforcement` keeps one frozen snapshot `{ revision, policy, revoked, claims }`:

| Field | Meaning |
| --- | --- |
| `revision` | the state generation; +1 on every `setPolicy` / `revoke`, unchanged by an effect claim |
| `policy` | the declaration every decision reads — no module-level binding a state change could leave behind |
| `revoked` | bounded (512) list of exact-match revocation entries over `intentId`, `destinationOrigin`, `operation`, `action`, `purpose` |
| `claims` | the capabilities whose effect is in flight (`Map` capability key → value-free summary) |

A **capability** is the canonical tuple `(operation, action, purpose, intentId,
destinationOrigin, labels)` of one mediated request; the summary holds names, origins, actions and
the attributable intent id only (INV-13). `controller.snapshot()` returns the frozen public view
(no values, no internal map); `controller.setPolicy(policy)` and `controller.revoke(entry)` are the
two state-change surfaces (a malformed or empty revocation entry throws `TypeError`).

### The three MED-07 rules and their surfaces

| Rule | Implementation |
| --- | --- |
| Parallel mediations of one capability: same snapshot, at most one effect | `beginEffect()` reads one snapshot, re-evaluates the request on it and, when it allows, commits the claim into a snapshot derived from that same snapshot — one synchronous step, so no parallel mediation can interleave between the decision and the claim. A second contender for the same capability denies with `mediation-capability-in-flight` and produces zero fetches; the winner's claim is released when its effect settles, so a sequential continuation (the peer HOCON and `links.json` fetches) still proceeds |
| A revocation in flight denies the next effect | `controller.revoke()` bumps the generation with the claim still held. The in-flight request is not cancelled (it was already issued); the next effect — the operation's own next fetch, a redirect hop, `engine.resolveRemote`'s pre-deny or a direct `globalThis.fetch` — is re-evaluated on the current snapshot and denies with `mediation-capability-revoked`, zero fetches, no session stored |
| A state change between decision and effect denies; no check-then-use window | `open()` records `decisionRevision` in the intent; the effect gate denies `mediation-state-changed` when the generation moved — whether the new policy still allows or now denies (a now-denying policy reports its own reason code). A state change injected **during** the decision (a policy `rules` getter calling `setPolicy`) is detected by snapshot identity (`state !== snapshot`) and denies `mediation-state-changed`; the claim commit never clobbers the injected state. A fresh `open()` over the current snapshot proceeds |
| Redirect hops | A permitted 3xx hop is decided and claimed by the same `beginEffect()` (`performWithRedirects`), and the hop's claim is released as soon as its fetch settles (also on a failed fetch), so a revocation in flight denies the hop and a hop chain stays sequential |
| Re-entry filtering | `filterSlyData()` reads the current snapshot's policy |

New reason codes in `ENFORCEMENT_REASON_CODES`: `mediation-capability-in-flight`,
`mediation-capability-revoked`, `mediation-state-changed`. `REVOCATION_FIELDS` is re-exported.

### Limits (declared, not hidden)

- The snapshot is **per install** (one `Engine` instance and its fetch wrapper); two installs do
  not share state. The layer adds no timer and no remote call (`NFR-09`); the runtime's own
  `maxConcurrency: 4` and 90 s composition deadline bound the work one install sees.
- The revocation list is bounded to 512 entries and matches exactly (no patterns, no prefixes) on
  the five request fields named above — never a payload value.
- The storage guard of `adapters/enforcement/channels.js` keeps its own install-time policy
  snapshot; MED-07 is asserted on the mediation surfaces (`open`, `engine.resolveRemote`,
  `globalThis.fetch`, redirect hops).
- `docs/threat-model.md` and the README limits are outside this task's edit surface (T-043).

## Files

| File | Change |
| --- | --- |
| `adapters/enforcement/state.js` | new: the frozen state snapshot, `capabilityOf`, `validateRevocation`, `matchesRevocation`, `withPolicy`/`withRevocation`/`withClaim`/`withoutClaim`, `publicSnapshot`, `REVOCATION_FIELDS` |
| `adapters/enforcement/index.js` | snapshot state, `beginEffect()` pre-effect gate, `decisionRevision` on intents, hop claims, `snapshot()`/`setPolicy()`/`revoke()`, three new reason codes, header docs |
| `tests/integration/helpers/enforcement-concurrency.mjs` | new: deferred fetch gates (a held in-flight request), an issued-request log, and a multi-tool-call SSE script so the runtime's own parallel dispatch runs under `maxConcurrency: 4` |
| `tests/integration/med-07.test.mjs` | new: **IT-MED-07** (3 tests: parallel + runtime budget, revocation in flight, three state-change cases) |
| `docs/evidence/T-027-concurrency.md` | this file |

No existing test, helper or runtime file was modified; `tests/integration/helpers/mediation-harness.mjs`
is imported unmodified.

## Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

### RED — before the implementation

```
$ node --test tests/integration/med-07.test.mjs
not ok 1 - IT-MED-07 parallel mediations of one capability yield at most one effect and no double spend
  error: Expected values to be strictly equal: + 'fulfilled' - 'rejected'   (med-07.test.mjs:81)
not ok 2 - IT-MED-07 a revocation arriving while a mediated operation is in flight denies the next effect
  error: Expected values to be strictly equal: 0 !== 1                      (med-07.test.mjs:251)
not ok 3 - IT-MED-07 a state change between decision and effect denies rather than proceeds
  error: Expected values to be strictly equal: undefined !== 0              (med-07.test.mjs:375)
1..3
# tests 3
# pass 0
# fail 3
exit code 1
```

All three failed on the first observable effect of their rule: the three parallel contenders
fulfilled instead of being refused (no capability claim), the in-flight request was never recorded
as a claim, and an intent carried no decision generation.

### GREEN — acceptance test

```
$ node --test tests/integration/med-07.test.mjs
1..3
# tests 3
# pass 3
# fail 0
exit code 0
```

Re-run five consecutive times: 3/3 each time.

### Regression proof for the shared wrapper

```
$ node --test tests/integration/med-01.test.mjs tests/integration/med-02.test.mjs \
    tests/integration/med-03.test.mjs tests/integration/med-04.test.mjs \
    tests/integration/med-05.test.mjs tests/integration/med-06.test.mjs \
    tests/integration/med-08.test.mjs tests/integration/med-09.test.mjs \
    tests/integration/choke-01.test.mjs tests/integration/choke-02.test.mjs \
    tests/integration/fc-02.test.mjs
1..40
# tests 40
# pass 40
# fail 0
exit code 0
```

### Full suite and conformance

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
1..160
# tests 160
# pass 160
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0

$ git status --short -- vendor/runtime 'scenario/*/runtime'
(empty)
```

### Diff stat

```
 adapters/enforcement/index.js                        | 253 ++++++++++++++++++++------   (217 insertions, 36 deletions)
 adapters/enforcement/state.js                        | new file, 179 lines
 tests/integration/helpers/enforcement-concurrency.mjs| new file, 152 lines
 tests/integration/med-07.test.mjs                    | new file, 548 lines
 docs/evidence/T-027-concurrency.md                   | new file, 151 lines
```

`odd/tasks/phase2.md` also shows as modified in the working tree: that change (the T3–T7 commit
markers and log entries L4/L5) pre-dates this task and was preserved untouched.
