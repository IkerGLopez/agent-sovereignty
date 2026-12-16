# T-026 evidence — redirects and alternate channels at the fetch wrapper, spec S7

Date: 2026-12-16. Task: plan T-026 (`plan.md:1600`), spec **S7** of `odd/tasks/phase2.md`.
Branch: `feat/phase2-adapters` (T-021 at `625c8ed`, T-022 at `6bd695b` committed). No commit, no
push, no dependency added or modified (`[D5]`). No runtime module byte edited (`[D3]`);
`vendor/runtime/**` and `scenario/*/runtime/**` untouched.

## What was built

### MED-08 — redirect policy at the `window.fetch` catch-all

`adapters/enforcement/index.js` now issues every mediated request with
`redirect: "manual"` and evaluates each 3xx as a new destination:

| Rule | Implementation |
| --- | --- |
| `redirect: "manual"` on every request the wrapper issues | `withManualRedirect(init)` is applied to the first request and to every permitted hop; the caller's own `redirect` mode is overridden (the runtime's MCP client asks for the platform default, which would follow `[O10]`) |
| A 3xx to a different origin is a new destination | the `Location` is resolved against the request URL; a fresh `MediationRequest` is built for the target origin (`intentId` derived from the current intent, label names from the intent) and `core/policy` `mediate()` decides it |
| Deny when the new origin is not permitted | on any decision other than `allow` the wrapper records a `redirect-refused` receipt (`kind`, `decision`, `reasonCode`, `labelsInvolved`, `intentId`, `operation: "redirect"`, `destinationOrigin`, `fromOrigin`, `url`, `method`, `status`) and throws `MediationRefusal` with action `redirect` — **the 3xx body is never read and the target is never contacted** |
| A cross-origin chain is evaluated hop by hop | a permitted hop records a `redirect-destination` receipt and an attribution for the new request, then reissues it with `redirect: "manual"`; a chain is bounded by `MAX_REDIRECT_HOPS = 5` and refused with `mediation-redirect-limit` beyond it |
| A 3xx with no `Location` (e.g. 304) | returned untouched: no new destination, no extra fetch, no decision record |
| `[O10]` defended at our wrapper | the runtime's MCP client keeps its own `fetch(url, {method, headers, body})` call; the wrapper overrides `redirect` to `manual` and refuses the hop, so the module needs no patch |

Failed-closed edges: an unparsable `Location` is refused as `mediation-unknown-destination`; the
hop method follows fetch semantics (303 and 301/302 `POST` downgrade to `GET` without the body and
its headers, 307/308 preserve method and body); every receipt holds label names only (INV-13).

### MED-09 — the channel disposition table of 6.8.2

`adapters/enforcement/channels.js` exports `CHANNEL_DISPOSITIONS` — one frozen row per channel
with **one** declared disposition (`mediated` or `refused`), the mechanism (`method`) and the
declared limit. Rows whose channel the runtime actually opens are `executed: true` and each has
one executed assertion in `IT-MED-09`. The four channels the runtime never opens are **static
rows** (`executed: false`, `static: true`, disposition `refused`) with the declared limit
`[L19]` and no guard and no executed assertion (simplification S-o, `plan.md:1755`).
Simplification S-n applies: no per-channel interception layer — the fetch catch-all is the one
network control point, and the storage/cookie row has one guard, `installStorageGuard`
(`operation: "write"` through `core/policy`, refusal throws `MediationRefusal` before anything is
stored, receipt holds the channel, the key name and label names only).

| Channel | Disposition | Executed? | How, or why not | Limit |
| --- | --- | --- | --- | --- |
| Site actions and the action bridge (`postMessage`, `MessagePort`, protocol `nsdeploy-actions-v1`) | mediated | yes | `engine.onActionConfirm` confirms `write` and `irreversible`; the action registry inspects arguments and throws to refuse (`[O7]`) | — (refusal surfaces as a record, not a clean skip: `[O7]`) |
| Coded-tool sandbox worker | mediated at entry; internals unmediated | yes | arguments pass `engine.sandbox.invoke` with the allow-filtered `sly_data` slice; the worker is isolated (no DOM, no imports, 15 s, one bundle per manifest) | `[L19]` (internals not intercepted) |
| Same-origin MCP call | mediated | yes | `engine.resolveMcp` pre-deny plus the `window.fetch` catch-all (`[O6]`) | — |
| `window.fetch` | mediated | yes | the fetch catch-all (MED-02, MED-05, MED-08) | — |
| `localStorage` / `sessionStorage` / cookies | mediated | yes | `installStorageGuard` mediates every persistence write; a labelled value is refused before storage | `[L5]` (a compromised page), `[L19]` (a captured native `setItem`) |
| LLM router request | mediated | yes | the `engine.top.llm` wrapper plus the catch-all; references and predicates only (LLM-01, LLM-03, MED-05) | `[L13]` |
| Observability artefacts (logs, traces, receipts, errors, telemetry, views) | mediated | yes | sanitised record builder: reason codes, label names and field names only (`[CONST §2.VI]`, SEC-09, RCP-05) | `[L13]` |
| `WebSocket` | static disposition: refused | no (static row, S-o) | no channel in the runtime or the scenario opens it; no guard installed, no executed assertion | declared unmediated: `[L19]` |
| `EventSource` | static disposition: refused | no (static row, S-o) | as `WebSocket` | declared unmediated: `[L19]` |
| `navigator.sendBeacon` | static disposition: refused | no (static row, S-o) | cannot be made conditional on a policy decision, so it is refused rather than mediated | declared unmediated: `[L19]` |
| Form submission | static disposition: refused | no (static row, S-o) | no form in the scenario carries a labelled field; a navigation outside the guard is declared unmediated | declared unmediated: `[L19]` |

The `[L#]` limits are recorded here because `docs/threat-model.md` is revised only in T-043 and
the README limits are outside this task's edit surface; `IT-MED-09` asserts that every static
row's `[L#]` entry appears in this file and carries no executed probe.

## Files

| File | Change |
| --- | --- |
| `adapters/enforcement/index.js` | `redirect: "manual"`, hop-by-hop redirect evaluation, `redirect-destination` / `redirect-refused` receipts, `MAX_REDIRECT_HOPS`, `REDIRECT_LIMIT` reason code; re-exports the channel table and the storage guard |
| `adapters/enforcement/refusal.js` | new: the shared `MediationRefusal` class (same identity as before; `index.js` re-exports it) |
| `adapters/enforcement/channels.js` | new: `CHANNEL_DISPOSITIONS` (11 rows), `CHANNEL_REASON_CODES`, `installStorageGuard` |
| `tests/integration/helpers/enforcement-redirects.mjs` | new: scripted 3xx routes on top of the unmodified mediation harness; records every issued request (`url`, `method`, `redirect`, `bodyText`), every served 3xx and a zero-high-water-mark stream whose `pull` count proves the 3xx body was never read |
| `tests/integration/helpers/enforcement-channels.mjs` | new: coded-tool fixture (network with `class: "CodedProbe"`, manifest `coded_tools.bundle`) |
| `tests/integration/med-08.test.mjs` | new: **IT-MED-08** (5 tests) |
| `tests/integration/med-09.test.mjs` | new: **IT-MED-09** (1 table test + 7 executed channel probes) |
| `docs/evidence/T-026-redirects-channels.md` | this file |

No existing test, helper or runtime file was modified; `tests/integration/helpers/mediation-harness.mjs`
and `tests/integration/helpers/consent-harness.mjs` are imported unmodified.

## Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

### RED — before the implementation

```
$ node --test tests/integration/med-08.test.mjs
1..5
# tests 5
# pass 0
# fail 5
exit code 1
```
All five failed on the first observable effect: the wrapper returned the 302/307 `Response`
instead of throwing `MediationRefusal` (`assert.ok(error instanceof MediationRefusal)` false, and
`assert.equal(response.status, 200)` got 302).

```
$ node --test tests/integration/med-09.test.mjs
SyntaxError: The requested module '../../adapters/enforcement/index.js'
  does not provide an export named 'CHANNEL_DISPOSITIONS'
1..1
# tests 1
# pass 0
# fail 1
exit code 1
```

### GREEN — acceptance tests

```
$ node --test tests/integration/med-08.test.mjs
1..5
# tests 5
# pass 5
# fail 0
exit code 0

$ node --test tests/integration/med-09.test.mjs
1..8
# tests 8
# pass 8
# fail 0
exit code 0
```

### PRESERVE — T-021/T-022 regression proof for the shared fetch wrapper

```
$ node --test tests/integration/med-01.test.mjs tests/integration/med-02.test.mjs \
    tests/integration/med-03.test.mjs tests/integration/med-04.test.mjs \
    tests/integration/med-05.test.mjs tests/integration/med-06.test.mjs \
    tests/integration/choke-01.test.mjs tests/integration/choke-02.test.mjs
1..19
# tests 19
# pass 19
# fail 0
exit code 0
```

### PRESERVE — full pre-existing IT set (all 15 pre-existing integration files rerun)

```
$ node --test tests/integration/adv-llm-01.test.mjs tests/integration/adv-llm-03.test.mjs \
    tests/integration/att-adapter.test.mjs tests/integration/choke-01.test.mjs \
    tests/integration/choke-02.test.mjs tests/integration/cry-03.test.mjs \
    tests/integration/cry-04.test.mjs tests/integration/fc-02.test.mjs \
    tests/integration/med-01.test.mjs tests/integration/med-02.test.mjs \
    tests/integration/med-03.test.mjs tests/integration/med-04.test.mjs \
    tests/integration/med-05.test.mjs tests/integration/med-06.test.mjs \
    tests/integration/rev-08.test.mjs
1..54
# tests 54
# pass 54
# fail 0
exit code 0
```

### Conformance

```
$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0
```

### Whole integration set and whole suite

```
$ node --test tests/integration/*.test.mjs
1..67
# tests 67
# pass 67
# fail 0
exit code 0

$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
1..157
# tests 157
# pass 157
# fail 0
exit code 0
```

### Shared-code differential note

The only pre-existing behaviour touched is the request init the catch-all passes to the platform:
it now always carries `redirect: "manual"` instead of the caller's init. A differential check of a
sibling command is not applicable (no command, option or parser); the regression proof is the
unchanged T-021/T-022 suites above, which assert the same attributions, receipts, network logs and
streamed `Response` bodies as before.

## Spec coverage (S7 / T-026)

| Item | Status | Where |
| --- | --- | --- |
| **S7** — redirects and alternate channels at the fetch wrapper | covered | `adapters/enforcement/index.js`, `adapters/enforcement/channels.js` |
| MED-08 — `redirect: "manual"`, a 3xx to another origin is a new destination, deny when unpermitted, chain evaluated hop by hop | covered | IT-MED-08 (302 and 307 denial, `[O10]` MCP redirect, permitted redirect receipted, two-hop chain, hop limit) |
| IT-MED-08 — 302/307 to an unpermitted origin denied with no body parsed and no labelled field sent | pass | `tests/integration/med-08.test.mjs` (5/5) |
| MED-09 — the channel disposition table of 6.8.2, one disposition per channel | covered | `CHANNEL_DISPOSITIONS` (11 rows) |
| IT-MED-09 — every executed channel one executed disposition, every unexecuted channel a static row with a `[L#]` entry | pass | `tests/integration/med-09.test.mjs` (8/8) |
| Simplification S-o | covered | static rows `websocket`, `eventsource`, `send-beacon`, `form-submission`: `executed: false`, `limit: "[L19]"`, no probe in `PROBES` |

## Limits and gaps stated plainly

- `WebSocket`, `EventSource`, `navigator.sendBeacon` and a form target carry **static disposition
  rows only** (S-o): no guard is installed, no executed assertion exists, limit `[L19]`. The
  table is an honest declaration, not a control.
- The `[L#]` limit entries live in this evidence file; `docs/threat-model.md` is revised in T-043
  and the README limits are outside this task's edit surface, so the README limit entry required
  by MED-09's catalogue line is still owed to T-043.
- The storage/cookie guard is one trivial guard (`installStorageGuard`, S-n) on the objects it is
  given; `indexedDB`, a native `setItem` captured before install, and a cookie set by a response
  header are unmediated (`[L19]`, `[L5]`). The `CRY-07` session-key storage guarantee is T-028's
  guard, not this one.
- A permitted hop reissues the request from the resolved URL and the call's `init`: a `Request`
  object's own headers are not replayed on the hop, and a one-shot stream body cannot be replayed
  (the platform's fetch fails closed). The hop limit is 5 permitted hops (`MAX_REDIRECT_HOPS`).
- The coded-tool sandbox row is executed in Node by replacing the reachable
  `engine.sandbox.invoke` instance surface with a recorder (Node has no browser `Worker`): the
  probe proves what crosses the entry, and declares the worker internals unmediated (`[L19]`); the
  worker isolation itself is the runtime's CSP/Worker behaviour, verified in the browser E2E
  (T-034).
- `localStorage`/`sessionStorage`/cookies are probed through Storage-shaped and document-shaped
  shims; the browser DOM/storage E2E half is T-034.
- Concurrency snapshotting (MED-07, T-027) is not part of this task: the fetch wrapper still
  re-evaluates `mediate()` immediately before the effect, which is the hook T-027 tightens.
