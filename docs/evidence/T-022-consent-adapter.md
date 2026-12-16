# T-022 evidence — consent adapter (`adapters/consent`), spec S3

Date: 2026-12-16. Task: plan T-022 (`plan.md:1596`), spec **S3** of `odd/tasks/phase2.md`.
Branch: `feat/phase2-adapters` (T-020 committed at `65e09c9`, T-021 at `625c8ed`). No commit, no
push, no dependency added or modified (`[D5]`).

## What was built

`adapters/consent/index.js` replaces the three visitor hooks on a runtime `Engine` instance
**after** `mountApp` and never edits a runtime module byte (`[O1]`, `[O2]`, `[D3]`). It imports
nothing, reads no storage and takes no destination policy decision (`adapters/enforcement` does
that).

| Surface (reachable instance property) | What the layer does | Requirement |
| --- | --- | --- |
| `engine.onConsent` | Delegates to the visitor hook the page attached before install (or `options.onConsent`). An unset, throwing or malformed hook REFUSES. Only `"allow"`, `"always"` and a strict boolean `true` allow; every other answer — including a falsy one the runtime's `decision \|\| "allow"` would turn into an allow — becomes the exact `"decline"` token, which is what makes `dispatchToolCall` call `releaseRemoteBudget` (`[O9]`). A decline is never remembered in `engine.consent` | MED-04, INV-16, INV-17 |
| `engine.requestConsent` | Defensive wrapper: an unset `engine.onConsent` returns `"decline"` instead of the runtime's `"allow"` default (`engine.js:185-186`); any non-`"allow"` answer reaches the runtime as the exact `"decline"` token | MED-04 (`[O3]`, `[O9]`) |
| `engine.onActionConfirm` + `engine.actions.execute` | The runtime only confirms `effect === "irreversible" && ctx.isTop` and hands a `write` an `async () => true` confirmation (`[RT SKILL §8]`, SEC-12). `actions.execute` routes any plan containing a `write` or `irreversible` action through the guarded gate, which shows the visitor each item's destination (`origin` / `destination`) and arguments; a `read` action is not confirmed; an unknown effect, a malformed plan or unclonable arguments are refused. A declined, unset or throwing hook returns `false`, so `ActionRegistry.execute` returns `null` and nothing runs | SEC-12, INV-15, INV-16 |
| `engine.onLinkRequired` | Delegates to the page's link prompt; an unset, throwing or malformed hook refuses the link (`null`) and a target that is not an http(s) URL is never returned | MED-04, INV-16 |

Records: a bounded `records` list (512 entries) holds the hook name, the decision, the reason
code, the destination origin/host, the action name, the effect and the argument **key names**
only — never a request text, never an argument value, never a labelled value (INV-13).
`CONSENT_REASON_CODES` is frozen and its values are distinct. `installConsent(engine,
{ onConsent, onActionConfirm, onLinkRequired })` is idempotent per engine instance (INV-14) and
returns `{ records, delegates, installed, uninstall() }`; `uninstall()` restores the captured
hooks, `requestConsent` and `actions.execute`.

The budget release is the runtime's own: the adapter's job is to return the exact `"decline"`
token (`[O9]`). It never decrements the composition counter itself and so can never double
release it.

## Files

| File | Content |
| --- | --- |
| `adapters/consent/index.js` | The consent adapter (new, 442 lines) |
| `tests/integration/helpers/consent-harness.mjs` | Offline variant of `mediation-harness.mjs` (imported, not edited): a site manifest declaring `actions.agentTools`, a registered website action per test, the three hooks attached as `mountApp` writes them, and `withSiteLocation()` for the runtime's local action-module loader | 
| `tests/integration/med-03.test.mjs` | **IT-MED-03** (2 tests): probe P-3 — a `write` action without confirmation does not execute (runtime gap proven on the baseline: it runs unconfirmed with no adapter; with the adapter and a declining hook the effect is zero, the tool result is the exact cancel receipt, the request carried destination and arguments and the record holds key names only); a confirmed `write` executes once with destination and arguments shown first |
| `tests/integration/med-04.test.mjs` | **IT-MED-04** (3 tests): probe P-4 — five sequential partner calls all declined in one turn (the runtime's own limits are 4 remote calls and 1 per peer, so the fifth card is only asked if every decline released the budget: no `composition_limit` trace note, zero peer fetches, `engine.consent` empty, exact declined output); an unset `onConsent` refuses on a headless engine while the same turn without the adapter contacts the peer (runtime default `[O3]` demonstrated); a throwing and a falsy answer both become the exact decline with the same released budget |
| `tests/unit/act-01.test.mjs` | **UT-ACT-01** (6 tests + reason-code guard): the decision branch — write/irreversible confirmed with destination and arguments, declined / unset / throwing / malformed hook does not execute, read not confirmed, unknown effect and malformed plan refused, unset consent hook refuses (runtime `requestConsent` default proven to allow on the baseline), answer normalisation, unset link hook refuses and invalid targets never returned |

No runtime module, no scenario file and no existing test or helper was changed by this task.

## Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

### RED — before `adapters/consent/index.js` existed

```
$ node --test tests/integration/med-03.test.mjs tests/integration/med-04.test.mjs \
    tests/unit/act-01.test.mjs
code: 'ERR_MODULE_NOT_FOUND',
url: 'file:///mnt/d/dev/open-agentic-web-hackathon/adapters/consent/index.js'
1..3
# tests 3
# pass 0
# fail 3
exit code 1
```

### GREEN — acceptance tests

```
$ node --test tests/integration/med-03.test.mjs tests/integration/med-04.test.mjs \
    tests/unit/act-01.test.mjs
ok 1 - IT-MED-03 a write action without confirmation does not execute
ok 2 - IT-MED-03 a confirmed write executes once with destination and arguments shown first
ok 3 - IT-MED-04 a decline refuses the peer contact and releases the remote budget
ok 4 - IT-MED-04 an unset onConsent hook refuses instead of allowing
ok 5 - IT-MED-04 a throwing or falsy onConsent answer refuses with the same decline
ok 6 - CONSENT_REASON_CODES: frozen, present and distinct
ok 7..12 - UT-ACT-01 (six decision-branch tests)
1..12
# tests 12
# pass 12
# fail 0
exit code 0
```

Per file: `med-03` 2/2, `med-04` 3/3, `act-01` 7/7.

### PRESERVE — the T-021 suite sharing the mediation harness, and conformance

```
$ node --test tests/integration/med-01.test.mjs tests/integration/med-02.test.mjs \
    tests/integration/med-05.test.mjs tests/integration/med-06.test.mjs \
    tests/integration/choke-01.test.mjs tests/integration/choke-02.test.mjs
1..14
# tests 14
# pass 14
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0
```

The change adds new files only: no existing command, option, parser or helper was touched, so the
differential regression check does not apply. `tests/integration/helpers/mediation-harness.mjs`
is imported by the new consent harness and left byte-identical.

## Byte-identical runtime tree

```
$ git status --short -- vendor/runtime 'scenario/*/runtime'
(empty)
```

## Limits and gaps (declared, not hidden)

- The visitor hook is the one attached at install time (`mountApp` writes each exactly once,
  `[O2]`). A page that reassigns `engine.onConsent` / `onActionConfirm` / `onLinkRequired` after
  install replaces the guard: install this adapter last. The `requestConsent` wrapper still
  refuses an `engine.onConsent` that is unset again after install.
- The confirmation record names argument keys, not values: the value is shown to the visitor
  hook (the UI dialog) and is deliberately absent from records and logs (INV-13).
- `engine.actions.execute` is wrapped on the instance; a plan executed through a different
  registry instance is not confirmed here.
- The browser E2E path that renders destination and arguments in the DOM (`E2E-SCN-05`) belongs
  to T-034, not this task.
- Not in this task: delegation (T-023), fail-closed error adapter (T-024), LLM guard (T-025),
  redirects (T-026), concurrency snapshot (T-027), key lifecycle (T-028).
