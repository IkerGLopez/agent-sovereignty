# T-020 — `adapters/policy-source`, spec S1

Date: 2026-12-16. Task: plan T-020, spec **S1** of `odd/tasks/phase2.md`. Clauses: plan.md:782 (scope and anti-goals of this adapter), plan.md:875 (policy declaration as additive keys in the manifest/network artifacts), plan.md:187 (CON-10), plan.md:319 (trace row CON-10 → `CT-TOL-01`, `CT-TOL-02`). Contracts: `docs/contracts.md` row `CON-10` (unknown manifest and network fields must not be rejected by any consumer); policy shape and INV-3…INV-7 in `core/policy`.

## Files (no dependency added; no commit; no `scenario/*/runtime/**` or `vendor/runtime/**` byte changed)

- `adapters/policy-source/index.js` — `POLICY_KEY`, `POLICY_SOURCE_REASON_CODES`, `loadPolicyFromManifest()`, `loadPolicyFromNetwork()`, `loadPolicy()`. Zero imports (no runtime module, no core re-implementation); `core/` imports nothing from `adapters/` (constitution.md §2.II, CORE-10).
- `tests/unit/policy-source.test.mjs` — 9 `node:test` cases for the adapter (CT-TOL-01/02 with our keys present, loading, tolerance, refusals).
- `tests/unit/policy-tolerance.test.mjs` — 4 `node:test` cases for the published artifacts: CT-TOL-01, CT-TOL-02 with our key present, and the `validateNetwork()` regression.
- `scenario/origin-a/agent-manifest.json`, `scenario/origin-b/agent-manifest.json`, `scenario/origin-c/agent-manifest.json` — one additive top-level key `sovereign_policy` each (+63 / +56 / +46 lines, no existing line touched).
- `docs/evidence/T-020-policy-source.md` — this evidence file.

## Policy source contract

| Item | Value |
| --- | --- |
| Additive key (manifest or network definition) | `sovereign_policy` (`POLICY_KEY`), the only key this adapter reads |
| Policy shape | `core/policy`'s `{ version: 1, rules: [...] }`; **not** re-implemented here (one parser, in the core) |
| `POLICY_SOURCE_REASON_CODES` (frozen) | `policy-loaded`, `policy-missing`, `policy-unparsable`, `policy-conflict` |
| Result record (frozen, key order) | `{ ok, reasonCode, policy }`; a refused result always has `policy: null` |

Rules enforced by the adapter:

- **Unknown keys tolerated** (CON-10): every artifact key that is not `sovereign_policy` is ignored, fatal to nothing, and leaves the loaded policy identical — including unknown keys inside runtime-owned blocks (`llm_router`, `peer_policy`, `networks[0]`) and inside the network definition.
- **Never a partial-policy acceptance**: the declared block is returned whole, by reference, never filtered, merged, normalised or mutated. It is never validated rule by rule here, so a declaration with an unknown key in the block, an unknown key in a rule, one unparsable rule beside valid ones, or a wrong `version` reaches `core/policy.mediate()`, which refuses every request with `REASON_CODES.UNPARSABLE_INPUT` (INV-4, INV-6). No valid subset can be accepted.
- **Fail-closed envelope**: no `sovereign_policy` key (or an explicit `undefined`), a non-object artifact → `policy-missing`; a non-object declaration, or a property read that throws → `policy-unparsable`; a declaration in both artifacts → `policy-conflict` (no silent precedence), and an unusable declaration in either artifact refuses the pair even when the other one is usable.
- **Inputs are never mutated**; every test asserts the artifact is byte-identical after a load, accepted or refused.

## Commands and observed output (repo root, Node 22.23.1, pnpm-only toolchain)

```
$ node --test tests/unit/policy-tolerance.test.mjs     # RED, before the manifest keys were added
not ok 1 - CT-TOL-01: the published manifest carries our policy key and build_network --check exits 0
# tests 4   # pass 3   # fail 1                          exit code 1

$ node --test tests/unit/policy-source.test.mjs        # RED, before adapters/policy-source existed
not ok 1 - tests/unit/policy-source.test.mjs  (ERR_MODULE_NOT_FOUND)
# tests 1   # pass 0   # fail 1                          exit code 1

$ node --test tests/unit/policy-tolerance.test.mjs     # GREEN
# tests 4   # pass 4   # fail 0                          exit code 0

$ node --test tests/unit/policy-source.test.mjs        # GREEN (after one fix: loadPolicy refuses a pair
# tests 9   # pass 9   # fail 0                          with one unusable declaration)   exit code 0

$ node scripts/conformance.mjs                         # existing caller of validateNetwork()/build_network
OK: 42/42 checks passed                                 exit code 0
  incl. PASS [CT-TOL-01] origin-a|b|c: unknown manifest key leaves build_network.mjs --check at exit 0
        PASS [CT-TOL-02] origin-a|b|c: unknown network key leaves validateNetwork() unchanged
        PASS [CON-05]    origin-a|b|c: validateNetwork() errors=0
```

Baseline before the change, for comparison: `node scripts/conformance.mjs` also printed `OK: 42/42 checks passed`; `validateNetwork()` on the three delivered networks returned `{"errors":[],"warnings":[],"externals":[],"mcps":[]}` before and after; `build_network.mjs --check` prints the same report (same WARNING lines, same `OK: these files are up to date:` list) before and after.

## Spec and test coverage

| Item | Status | Where |
| --- | --- | --- |
| **S1** — load our declarative policy from additive manifest/network keys | covered | `adapters/policy-source/index.js`, `tests/unit/policy-source.test.mjs` |
| `CT-TOL-01` with our key present (manifest, unknown-key injection, `build_network --check` exit 0) | covered | `tests/unit/policy-tolerance.test.mjs` (temp copy; published artifacts untouched) |
| `CT-TOL-02` with our keys present (network, unknown-key and policy-key injection, `validateNetwork()` JSON-identical) | covered | `tests/unit/policy-tolerance.test.mjs` |
| `validateNetwork()` unchanged — regression pinning the prior result and the prior rejection of an empty `tools` array | covered | `tests/unit/policy-tolerance.test.mjs` |
| Unknown keys tolerated, never fatal, never changing the loaded policy | covered | `tests/unit/policy-source.test.mjs` |
| Never a partial-policy acceptance (4 broken-declaration cases, each denied by `mediate()`) | covered | `tests/unit/policy-source.test.mjs` |
| Rejected input leaves the artifact unchanged | covered | `tests/unit/policy-source.test.mjs` |
| `core/` stays demo-agnostic (no import of `adapters/`, `scenario/`, `runtime/`) | preserved | no `core/` file changed |

## Limits and gaps

- **The published network definitions carry no `sovereign_policy` key.** `scenario/*/<network>.network.json` is a build product of its `.hocon` source, and `vendor/scripts/build_network.mjs --check` compares the generated JSON with the published file byte for byte, so a key added to the JSON alone would fail `CON-02`. The `.hocon` files are outside this task's allowed edit surfaces, so the adapter supports the network key and it is covered by test (CT-TOL-02 probe and `tests/unit/policy-source.test.mjs`), while the three shipped origins declare their policy in the manifest only. Adding the key to the `.hocon` and rebuilding the JSON is the follow-up that needs the `.hocon` files in scope.
- `loadPolicy({ manifest, network })` refuses two declarations as `policy-conflict` even when they are identical; a site declares its policy at one level only.
- The policies now declared in the three manifests are demo declarations in the frozen `core/policy` shape; they are not yet consumed by any enforcement path (T-021).
- The adapter validates only the envelope. Policy-shape validity is `core/policy`'s single parser; a broken block is refused at evaluation time (INV-6), not by this loader.
