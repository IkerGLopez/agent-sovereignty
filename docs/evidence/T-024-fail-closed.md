# T-024 evidence — fail-closed error adapter (`adapters/fail-closed`), spec S5

Date: 2026-12-16. Task: plan T-024 (`plan.md:1598`), spec **S5** of `odd/tasks/phase2.md`.
Branch: `feat/phase2-adapters` (T-020 at `65e09c9`, T-021 at `625c8ed`). No commit, no push, no
dependency added or modified (`[D5]`). No file of `vendor/runtime/**` or `scenario/*/runtime/**`
was touched.

## What was built

`adapters/fail-closed/index.js` is the error boundary of the layer. Exactly three failure
classes exist and each has one frozen reason code (`FAILURE_CLASSES`,
`FAIL_CLOSED_REASON_CODES`, `REASON_CODE_BY_FAILURE_CLASS`):

| Failure class | Reason code | Refusal, never an implicit allow |
| --- | --- | --- |
| `parse-error` | `fail-closed-parse-error` | a manifest, network artifact or JSON body that cannot be parsed; an explicit parse failure; a `SyntaxError` anywhere inside a guarded surface |
| `unknown-destination` | `fail-closed-unknown-destination` | an absent, empty, unparsable or credentialed request target |
| `adapter-exception` | `fail-closed-adapter-exception` | any adapter surface, hook or parser that throws or is missing; a mediation adapter that fails to install; an unknown declared class |

Every refusal is one frozen record
`{ ok: false, decision: "deny", failureClass, reasonCode, labelsInvolved, intentId,
destinationOrigin, surface, receipt }`; `FailClosedRefusal` is the thrown form and its message
holds the reason code, the class and the surface name only.

**Sanitised receipts.** Every refusal carries a receipt built *only* through
`core/observability.record()` (contracts.md row `Observability`, INV-13): the core's six-field
allow-list and the core's token check decide what a receipt may contain, so the guarantee is not
re-implemented here. A raw error message, an artifact snippet, a request body or free text has no
field it can enter; a label **value** in the label-name position is rejected by the core's own
validator and dropped, never echoed (constitution §2.VI); a scalar that is not a token is dropped
and the decision stays `deny`. The destination is recorded as an **origin** only
(`scheme://host[:port]`), which by construction carries no userinfo, path, query or fragment, so
a credential embedded in a URL cannot reach a receipt, a refusal or a refusal message. A
`core/observability.scan()` over the artifacts of every fault case returns `0`.

**Installation** (`installFailClosed(engine, options)`) reuses the technique of
`adapters/enforcement` — reachable instance surfaces plus `globalThis.fetch`, never a module
binding (`[O1]`, plan.md:1588-1590) — and idempotency per engine instance:

| Surface | What the layer does |
| --- | --- |
| `installEnforcement` (inside the guard) | the mediation adapter is installed through the guard; if it throws, the layer enters **refusal-only mode** instead of leaving the engine unmediated: every outbound request and every mediated surface refuses |
| `engine.resolveRemote` / `engine.resolveMcp` | the destination is resolved first: an absent, unparsable or credentialed target is refused `unknown-destination` before the runtime's fetch-and-run path is reached |
| `globalThis.fetch` (`window.fetch`) | destination check, then the mediation layer's catch-all, then a **JSON body validation** of `application/json` / `+json` responses through a clone. A corrupt manifest or network artifact is refused *before* the runtime's own `JSON.parse` can quote a snippet of it into an error string or a `trace.fail()` entry. The original `Response` object is returned untouched (MED-05 holds: a `text/event-stream` body is never read or buffered) |
| `engine.loadTop`, `engine._compile`, `engine.runTurn` | an escaping failure becomes a refusal whose message is the sanitised one, before the runtime's `trace.fail()` records it |
| `engine.onConsent`, `engine.onActionConfirm`, `engine.onLinkRequired` | an unset or throwing hook is a refusal (`decline` / `false` / `null`) with a sanitised receipt. This is the fail-closed default only; the consent semantics of MED-04 belong to T-022 |
| `controller.open` / `filterSlyData` | guarded delegation to the mediation controller; with no mediation controller, nothing opens and every returned field is dropped |

A refusal already raised by the mediation layer (`MediationRefusal`) passes through the surface
wrappers unchanged — same reason code, same receipt, no second refusal recorded.

Exported API: `FAILURE_CLASSES`, `FAIL_CLOSED_REASON_CODES`, `REASON_CODE_BY_FAILURE_CLASS`,
`FailClosedRefusal`, `sanitiseReceipt`, `refusalOf`, `refuse`, `guard`, `parseArtifact`,
`resolveDestination`, `installFailClosed`.

## Files

| File | Content |
| --- | --- |
| `adapters/fail-closed/index.js` | The fail-closed error adapter (new, 797 lines) |
| `tests/unit/fc-01.test.mjs` | **UT-FC-01** (9 tests): frozen class/code tables; an adapter exception with a labelled literal, an e-mail and a credential in its message; `SyntaxError` and declared parse failures; `parseArtifact` on corrupt and non-text artifacts; `resolveDestination` on every unknown shape and on a credentialed URL; receipt label-name filtering (values dropped, never echoed); a hostile proxy, non-Error throws and rejected promises; pass-through of a refusal already raised; no mutation of the caller's context; an unknown class refused as an adapter exception |
| `tests/integration/helpers/fail-closed-harness.mjs` | Thin decorator over the shared `mediation-harness.mjs` (not edited): serves one injected fault per URL and still records it in the shared `networkLog`/`requests`/`served` |
| `tests/integration/fc-02.test.mjs` | **IT-FC-02** (8 tests): corrupt manifest (with the baseline leak shown, then refused); corrupt network artifact; unknown destination, credential-bearing destination and missing peer URL (zero fetches); unset consent hook (baseline allow shown, then refused); throwing consent hook; a mediation adapter that throws while installing (refusal-only mode); a returned field whose label declaration is corrupt; the permitted path, mediation pass-through and `uninstall()` restoration |

No scenario file, no existing helper and no runtime module was changed.

## Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

### RED — the final test files against a base-commit copy without `adapters/fail-closed/`

A scratch copy of `HEAD` outside the worktree (`/tmp/tmp.HwngA7AZXI`, `git archive HEAD`) with
only the two new test files and the new helper copied in:

```
$ node --test tests/unit/fc-01.test.mjs tests/integration/fc-02.test.mjs
code: 'ERR_MODULE_NOT_FOUND'
url: 'file:///tmp/tmp.HwngA7AZXI/adapters/fail-closed/index.js'
1..2
# tests 2
# pass 0
# fail 2
exit code 1
```

### GREEN — acceptance tests

```
$ node --test tests/unit/fc-01.test.mjs tests/integration/fc-02.test.mjs
1..17
# tests 17
# pass 17
# fail 0
exit code 0
```

Per file: `fc-01` 9/9 (UT-FC-01), `fc-02` 8/8 (IT-FC-02).

### PRESERVE — existing suites and conformance

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
1..144
# tests 144
# pass 144
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0

$ git status --short -- vendor/runtime 'scenario/*/runtime'
(empty)
```

The change adds new files only: no existing command, option, parser or helper was modified, so
the differential regression check does not apply. The PRESERVE case inside IT-FC-02 runs a
complete mediated turn through the layer (the turn text, the filtered re-entry fields, the
attributions and the intents are unchanged; the fail-closed layer records no fault), asserts
that a mediation refusal passes through unchanged, and asserts that `uninstall()` restores every
wrapped surface and is safe to call twice.

## The leak the parse refusal closes

`JSON.parse('... "secret_note":secret-42}')` throws
`Unexpected token 's', ..."ret_note":secret-42}" is not valid JSON`: the engine's own message
quotes a snippet of the body. The runtime's `loadTop()` catches it and records it with
`trace.fail(span, err)` (`vendor/runtime/engine.js:238`, `vendor/runtime/trace.js:62`), so a
corrupt artifact would put the labelled literal in an error string and a trace entry
(constitution §2.6.4 / §2.VI). IT-FC-02 shows the leak in a baseline run without the layer and
then shows that with the layer the artifact is refused at the fetch boundary: the turn never
starts, `engine.top` stays `null`, the trace error is
`fail-closed refusal: fail-closed-parse-error (parse-error at fetch-body)`, and the labelled
literal and the artifact key appear in no receipt, refusal, trace entry, history entry or
request log.

## Spec coverage (S5 / T-024)

| Item | Status | Where |
| --- | --- | --- |
| **S5** — parse errors, unknown destinations and adapter exceptions become refusals with sanitised receipts | covered | `adapters/fail-closed/index.js` |
| UT-FC-01 — corrupt policy, unknown label, unknown destination, adapter exception → refusal, never an implicit allow | covered | `tests/unit/fc-01.test.mjs` (9 tests) |
| IT-FC-02 — the same faults injected at the runtime, plus the unset consent hook | covered | `tests/integration/fc-02.test.mjs` (8 tests) |
| SEC-07 — corrupt policy JSON, unknown label, missing peer URL, thrown adapter all produce `deny` | covered | IT-FC-02 tests 1, 2, 3, 5, 6, 7 |
| plan.md:787 — convert parse/network/adapter errors into refusals with a reason code; never leak sensitive detail in the error | covered | receipts built only through `core/observability.record()`; `scan()` returns 0 in every fault case |
| plan.md:881 — any adapter failure becomes a refusal with a sanitised receipt | covered | `guard`, `refusalOf`, `installFailClosed` surface wrappers |
| plan.md:1285 — manifest or network unparsable: refuse the turn, emit a sanitised receipt and a reason code, do not retry blindly | covered | IT-FC-02 tests 1 and 2; no retry path exists |
| constitution §2.V / §2.VI | covered | refusal is the only outcome for the three classes; receipts hold label names and tokens only |

## Limits and gaps stated plainly

- **Non-JSON artifacts are not body-validated at the fetch boundary.** An artifact served with a
  non-JSON content type (for example `text/plain` HOCON) is parsed by the runtime, and the
  runtime's `trace.fail()` records its error inside `loadTop` before this layer sees the error.
  Our origins ship `.network.json` as `application/json`, which is validated here. This is a
  declared limit of the layer, not a claim of universal coverage.
- **JSON responses are buffered through a clone for validation.** Streamed responses
  (`text/event-stream`) are never read or buffered; a JSON body of unbounded size would be
  buffered. A `Response` whose body cannot be cloned is refused (`adapter-exception`).
- **The hook wrappers capture the hook installed at install time.** A later adapter that
  replaces `engine.onConsent` outright (T-022, `adapters/consent`) removes this wrapper; install
  T-022 first or re-install after it to keep the fail-closed default. The fail-closed default is
  covered here; the consent semantics of `MED-04` (destination and arguments, budget release on
  decline) are **not** in this task.
- **A partially installed mediation adapter leaves its own registry wrapper behind**; in
  refusal-only mode nothing can fetch, so it is inert, and this adapter does not reach into
  `adapters/enforcement` state to undo it.
- **The mediation layer's own receipts are T-021's.** For a request the fail-closed layer lets
  through to the mediation layer, the receipt that layer records is theirs; this task's receipts
  (the sanitised `Observability` records) hold no URL at all. A credential-bearing destination is
  refused here *before* the mediation layer's catch-all, so it cannot reach that layer's `url`
  field either (IT-FC-02 test 3).
- **Redirects (MED-08), the alternate-channel table (MED-09), the concurrency snapshot (MED-07)
  and the LLM guard (T-025) are out of scope** and untouched.
- **Receipts are in-memory sanitised records**; signing them is `core/receipts`' business.
- **Browser-side DOM/storage assertions** (`E2E-SCN-*`) land with T-034; these tests run the
  vendored runtime offline in Node.
