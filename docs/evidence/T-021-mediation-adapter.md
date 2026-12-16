# T-021 evidence — mediation adapter (`adapters/enforcement`), spec S2

Date: 2026-12-16. Task: plan T-021 (`plan.md:1595`), spec **S2** of `odd/tasks/phase2.md`.
Branch: `feat/phase2-adapters` (T-020 committed at `65e09c9`). No commit, no push, no dependency
added or modified (`[D5]`).

## What was built

`adapters/enforcement/index.js` installs one effective control point on a runtime `Engine`
instance plus the global `fetch` (the browser's `window.fetch`), and never edits a runtime module
byte (`[O1]`, plan.md:1588-1590):

| Surface (reachable instance property) | What the layer does | Requirement |
| --- | --- | --- |
| `engine.resolveRemote` | Builds the `MediationRequest` for the resolved peer origin, calls `core/policy` `mediate()` **before** the runtime's fetch-and-run path starts; a refusal throws `MediationRefusal` with a receipt and no packet leaves | MED-02, MED-01 |
| `engine.resolveMcp` | Same pre-deny for an MCP endpoint origin | MED-02 |
| `globalThis.fetch` (`window.fetch`) | Catch-all: a request is performed only when its destination origin has an open mediated intent **and** a fresh `mediate()` on the current policy still answers `allow`. The original `Response` object is returned untouched (readable streamed body). No intent → refuse; unparsable URL → refuse | MED-02, MED-05, MED-06 |
| `engine.registry.set` / `.get` → `Session.invoke` | Re-filters the peer's returned `sly_data` field by field before the caller accepts it; the kept map is rebuilt from entries | MED-03 |

Policy delegation: the declaration is read through `adapters/policy-source`
(`loadPolicy({ manifest, network })`, our additive `sovereign_policy` key) and every decision is
`core/policy` `mediate()`. The adapter builds the request (destination origin, operation, label
**names** derived with `core/labels.labelOf`, an attributable `intentId`) and enforces the result;
it never re-implements a matcher or a decision. A refused declaration reaches `mediate()` as
`null` and every request is refused as `unparsable-input` (INV-4/INV-6).

Deny by default: unknown/unparsable destination, an empty or missing intent id, a returned field
with no declared label and no label contributor inside its value, unparsable returned data and an
adapter error are all refusals. Refusal receipts hold the reason code, label names, field names
and intent ids only — never a value (INV-13).

Exported API: `ENFORCEMENT_REASON_CODES`, `MediationRefusal`, `installEnforcement(engine,
{ manifest | network | policy, intentId, fieldLabels, destinations, fetchHost })` returning a
controller with `receipts`, `attributions`, `intents()`, `open()`, `filterSlyData()`,
`policySource`, `installed`, `uninstall()`. Install is idempotent per engine instance (INV-14).

## Files

| File | Content |
| --- | --- |
| `adapters/enforcement/index.js` | The mediation adapter (new) |
| `tests/integration/helpers/mediation-harness.mjs` | Offline harness: serves the fixture origins (site manifest with `sovereign_policy`, partner network, scripted MCP, scripted SSE model, an undeclared origin) through an injected fetch loader and runs the vendored `Engine` unmodified in Node; records every request in a network log and hashes runtime trees |
| `tests/integration/med-01.test.mjs` | **IT-MED-01** (5 tests): pre-deny at `resolveRemote` and `resolveMcp` with zero fetches, unauthorised direct fetch refused, byte-identical runtime tree, instance-surface-only + idempotent install |
| `tests/integration/med-02.test.mjs` | **IT-MED-02** (4 tests): re-entry filter on a full turn and at the wrapped `Session.invoke`; undeclared field refused; a value carrying its own label contributor refused even when declared public |
| `tests/integration/med-05.test.mjs` | **IT-MED-05**: the catch-all returns the loader's own streamed `Response` (unread, unlocked), parses identically chunk by chunk to the unwrapped one, and leaves the turn text identical to the baseline |
| `tests/integration/med-06.test.mjs` | **IT-MED-06** (2 tests): a fetch outside any mediated intent, the engine's own origin with no intent, and an unparsable URL are refused with a reason code, a receipt and zero fetches; an install with no attributable intent authorises nothing |
| `tests/integration/choke-01.test.mjs` | **IT-CHOKE-01**: one turn calling a `kind: "agent"` intra-network tool and a `kind: "remote"` partner tool; every request on both paths is attributed in order to a mediated intent; the peer requests carry the `resolveRemote` intent; nothing on the mediated paths is refused; a post-turn egress to an undeclared origin is refused with zero fetches |
| `tests/integration/choke-02.test.mjs` | **IT-CHOKE-02**: the peer's returned labelled field is filtered on re-entry; only the public field is accepted into agent context; the labelled value appears in no result, history, trace, receipt or attribution; a labelled field the page never held is dropped from the returned object |

No scenario file, no PoC script and no runtime module was changed by this task.

## Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

### RED — before `adapters/enforcement/index.js` existed

The six acceptance files first, then re-observed for the final test set in a scratch copy of the
repository that lacked `adapters/enforcement/` (`/tmp/tmp.zTQYh5oLS8`):

```
$ node --test tests/integration/med-01.test.mjs tests/integration/med-02.test.mjs \
    tests/integration/med-05.test.mjs tests/integration/med-06.test.mjs \
    tests/integration/choke-01.test.mjs tests/integration/choke-02.test.mjs
code: 'ERR_MODULE_NOT_FOUND'
url: 'file:///.../adapters/enforcement/index.js'
1..6
# tests 6
# pass 0
# fail 6
exit code 1
```

### GREEN — acceptance tests

```
$ node --test tests/integration/med-01.test.mjs tests/integration/med-02.test.mjs \
    tests/integration/med-05.test.mjs tests/integration/med-06.test.mjs \
    tests/integration/choke-01.test.mjs tests/integration/choke-02.test.mjs
1..14
# tests 14
# pass 14
# fail 0
exit code 0
```

Per file: `med-01` 5/5, `med-02` 4/4, `med-05` 1/1, `med-06` 2/2, `choke-01` 1/1, `choke-02` 1/1.

### PRESERVE — existing suites and conformance

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
1..87
# tests 87
# pass 87
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0
```

The change adds new files only: no existing command, option, parser or helper was touched, so the
differential regression check does not apply.

## Byte-identical runtime tree

```
$ git status --short -- vendor/runtime 'scenario/*/runtime'
(empty)

$ diff -r vendor/runtime scenario/origin-a/runtime   # and origin-b, origin-c
(no output: byte-identical)
```

`IT-MED-01 the runtime module tree is byte-identical to the vendored copy across a mediated turn`
also hashes every file of `vendor/runtime`, the three `scenario/*/runtime` copies and the two PoC
fixture runtime copies with SHA-256: all six trees match before the turn, and `vendor/runtime` is
unchanged after a mediated turn (checksum diff **0 entries**).

## Spec coverage (S2 / T-021)

| Item | Status | Where |
| --- | --- | --- |
| **S2** — mediation adapter over the reference runtime, installed with a byte-identical runtime module tree | covered | `adapters/enforcement/index.js` |
| MED-01 — reachable instance surface + `window.fetch`, no runtime module byte edited | covered | IT-MED-01 (checksum + instance-surface/idempotency tests) |
| MED-02 — pre-deny at `resolveRemote`/`resolveMcp`; catch-all refuses unauthorised fetches; zero fetches for a refused destination | covered | IT-MED-01, IT-CHOKE-01 |
| MED-03 — returned `sly_data` re-filtered at `engine.registry` / `Session.invoke` | covered | IT-MED-02, IT-CHOKE-02 |
| MED-05 — catch-all preserves a readable `Response` body; a turn is unchanged | covered | IT-MED-05 |
| MED-06 — a request that cannot be attributed to a mediated decision is refused with a reason code and a receipt | covered | IT-MED-06 |
| IT-MED-01, IT-MED-02, IT-MED-05, IT-MED-06, IT-CHOKE-01, IT-CHOKE-02 | pass | `tests/integration/*.test.mjs` |
| MED-04 (consent), MED-07 (concurrency), MED-08 (redirects), MED-09 (channel table) | **not in this task** | T-022, T-027, T-026 |

## Limits and gaps stated plainly

- The `require_consent` decision is not granted by this adapter: a destination or returned field
  whose policy decision is `require_consent` is refused here, with the core's reason code. The
  consent adapter (T-022) is what turns a consent answer into permission.
- Redirect policy (`redirect: "manual"`, re-evaluation hop by hop, MED-08) and the state snapshot
  under concurrency (MED-07) are not implemented here; they belong to T-026 and T-027. The
  adapter re-evaluates the intent through `mediate()` on every fetch, which is the hook T-027
  tightens.
- The alternate channels of the MED-09 enumeration are not touched by this task.
- `IT-CHOKE-01`/`IT-CHOKE-02` run the vendored runtime offline in Node at the integration level;
  the browser-side DOM/storage half of the same assertion (`E2E-SCN-02`) lands with T-034.
- A `Session` written straight into `registry.cache` (bypassing `registry.set`/`.get`) is not
  wrapped; the cache's public methods are the documented interception point (MED-03).
- `fieldLabels` is the caller's declaration of the label names a returned field carries; a field
  with neither a declaration nor a label contributor inside its value is refused.
- Relative request URLs are resolved against `engine.originUrl` (browser semantics); a URL that
  does not parse is refused as an unknown destination.
- The adapter does not sign receipts; refusal receipts are in-memory records with label names,
  field names and reason codes only (receipt signing is T-015/T-019's core module).
