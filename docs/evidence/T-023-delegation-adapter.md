# T-023 — delegation adapter (spec S4)

Task T-023 (plan.md:1597, spec **S4** of `odd/tasks/phase2.md`): resolve `links.json` symbolic refs
to peer identities; issue and attenuate one authorization across the fixed A→B→C path (`CRY-04`).
Acceptance: `PT-ATT-01/02/03` through the adapter; `ADV-PEER-01` refused; `IT-CRY-04` binding to
origin, action and purpose. Token format: Biscuit (`D-T009-2`, `TOKEN_FORMAT`); attenuation only
narrows.

## Files

| File | What |
| --- | --- |
| `adapters/delegation/index.js` | `resolvePeerIdentity`, `issueAuthorization`, `attenuateAuthorization`, `verifyAuthorization`, `handlePeerRequest`, `installDelegation`, `DelegationRefusal`, `DELEGATION_REASON_CODES` |
| `tests/property/attenuation-adapter.test.mjs` | `PT-ATT-01`, `PT-ATT-02`, `PT-ATT-03` through the adapter (seeded generator, 60 cases each) |
| `tests/integration/att-adapter.test.mjs` | `ADV-PEER-01` (all three attacks), `links.json` resolution table, installation on the engine instance, issuance refusals |
| `tests/integration/cry-04.test.mjs` | `IT-CRY-04`: the fixed A→B→C path through the shipped scenario `links.json` documents |
| `tests/integration/helpers/delegation-harness.mjs` | three-origin fixture that reuses `mediation-harness.mjs` (`Engine`, `ROOT`, `hashTree`, `rejectionOf`) and serves the shipped `scenario/origin-{a,b,c}/links.json` |

No runtime module is read, patched or imported by the adapter: the install wraps
`engine.resolveLink` on the reachable engine instance only (`[O1]`, INV-14 idempotent).
`vendor/runtime/**` and `scenario/*/runtime/**` are untouched (`git status --short -- vendor/runtime
'scenario/*/runtime'` empty).

## What the adapter does (and refuses)

- **Symbolic refs → peer identities.** `resolvePeerIdentity(links, {sourceOrigin, network, reference})`
  reads a published `links.json` (`version: 1`, `networks[name][ref] -> URL`) and yields the frozen
  peer identity `{identity, origin, network}` (`identity` = `origin + "/" + network folder`). Refusals,
  never guesses: `link-unparsable` (wrong version, missing `networks`, non-string target, relative
  URL, non-http(s) scheme, query/fragment), `peer-identity-missing` (no network path segment),
  `link-unresolvable` (unknown network, unknown reference, `__proto__` key), `link-self-origin`
  (target at the publisher's own origin — `docs/contracts.md` `links.json` "distinct origins").
- **Issue (A).** `issueAuthorization` mints one Biscuit authorization whose binding claims are the
  recipient origin, the action and the purpose (`CRY-04`). Every grant must be at the recipient
  origin (`origin-mismatch`) and the grant set must include the bound `(origin, action, purpose)`
  (`not-granted`).
- **Attenuate once (B).** `attenuateAuthorization` is the one hop of the fixed A→B→C path
  (`FIXED_ATTENUATION_HOPS = 1`): it verifies the chain against the root key, refuses a second hop
  (`hop-limit-exceeded`), a hop to the same origin (`link-self-origin`), a hop aimed at another
  recipient (`origin-mismatch`) and delegates the narrowing to `core/attenuation.attenuate`, which
  refuses a widening with `widening-refused` plus its recordable refusal record. A narrowing never
  changes the binding.
- **Verify (C).** `verifyAuthorization` verifies the chain offline against the pinned root key,
  then the binding (`origin-mismatch`, `action-mismatch`, `purpose-mismatch`), the permitted set
  (`not-granted`), the hop budget, the validity window at the explicit `now` with
  `CLOCK_SKEW_SECONDS` (`expired`, `not-yet-valid`) and, when a revocation list is supplied, the
  separate status predicate (`revoked`, `status-unknown`).
- **The peer door (ADV-PEER-01).** `handlePeerRequest` answers a widening delegation request
  (`widening-refused` + `recordable`), a labelled-field re-request (`labelled-field-refused`;
  a delegation names origin/action/purpose only, so there is no path to a labelled field) and a
  valid signed receipt — or its JSON text, or a recordable refusal record — replayed as an
  authorization (`receipt-not-an-authorization`). Every refusal is frozen and carries a receipt
  with a fixed key set: origins, names and digests only, never a value (INV-13).
- **Installation.** `installDelegation(engine, options)` wraps `engine.resolveLink` so a symbolic
  reference must resolve to a peer identity from the origin's published `links.json` (the links the
  runtime compiled from it, never a link stored only in the browser) before the runtime's own link
  path starts; an unresolvable reference throws `DelegationRefusal` with zero fetches and is
  receipted.

## Observed

| Command | Exit | Result |
| --- | --- | --- |
| `node --test tests/property/attenuation-adapter.test.mjs tests/integration/att-adapter.test.mjs tests/integration/cry-04.test.mjs` (RED, before the adapter existed) | 1 | `# tests 3 / # pass 0 / # fail 3` — `ERR_MODULE_NOT_FOUND: adapters/delegation/index.js` |
| `node --test tests/property/attenuation-adapter.test.mjs` | 0 | `# tests 3 / # pass 3 / # fail 0` |
| `node --test tests/integration/att-adapter.test.mjs` | 0 | `# tests 7 / # pass 7 / # fail 0` |
| `node --test tests/integration/cry-04.test.mjs` | 0 | `# tests 5 / # pass 5 / # fail 0` |
| `node --test $(git ls-files 'tests/*.test.mjs' 'tests/**/*.test.mjs') tests/integration/att-adapter.test.mjs tests/integration/cry-04.test.mjs tests/property/attenuation-adapter.test.mjs` | 0 | `# tests 102 / # pass 102 / # fail 0` (every test tracked at the base commit plus the three new files; includes `PT-ATT-01…03` and `IT-CRY-03` of `core/attenuation`, unchanged) |
| `node scripts/conformance.mjs` | 0 | `OK: 42/42 checks passed` |
| `git status --short -- vendor/runtime 'scenario/*/runtime'` | 0 | empty |

## Coverage

- `PT-ATT-01` the permitted set issued and attenuated through the adapter is a subset of the
  grantor's permitted set; the binding (origin, action, purpose) is unchanged by the hop.
- `PT-ATT-02` no sequence of adapter attenuations and hops restores a removed right: the one hop
  narrows, every later attempt is refused `hop-limit-exceeded`, and a refused attempt leaves the
  stored authorization byte-identical and its permitted set unchanged.
- `PT-ATT-03` a widening request through the adapter (a right outside the permitted set, or a later
  `exp`) is refused `widening-refused`, not clamped, with a frozen receipt (capability digest,
  narrowing names, permit names) and the `core/attenuation` recordable record; the grantor's token
  and permitted set are unchanged.
- `ADV-PEER-01` all three hostile peer moves are refused fail-closed with receipts and no widening
  path: a widening delegation request (`widening-refused`), a labelled-field re-request
  (`labelled-field-refused`, no value in the receipt), and a valid signed receipt replayed as an
  authorization (`receipt-not-an-authorization`). Plus the `links.json` refusal table and the
  idempotent install with zero fetches for an undeclared symbolic ref.
- `IT-CRY-04` the shipped `scenario/origin-{a,b,c}/links.json` resolve to the peer identities of
  the fixed A→B→C path; A issues one Biscuit authorization for C, B attenuates it exactly once, C
  verifies it; the token is refused at origin B (`origin-mismatch`) and for action `book`
  (`action-mismatch`) or another purpose (`purpose-mismatch`); a right the hop removed is refused
  (`not-granted`); expired, not-yet-valid, beyond-one-hop and revoked/unknown-status tokens refuse.

## Limits, debt and observations

- **The browser/Workers loader of `core/attenuation` is NOT delivered here.** This slice makes no
  change to `core/attenuation`: the T-013 loader debt (`core/attenuation/biscuit.js` reads the
  installed `.wasm` with `node:fs`; `core/attenuation/index.js` uses `node:crypto` for synchronous
  hashing and randomness, which has no standard synchronous browser equivalent — `core/revocation`
  hashes asynchronously with `crypto.subtle`) cannot be closed without replacing the operator's
  synchronous hashing API. The adapter is therefore Node-runnable in this slice; the browser and
  Workers loaders remain open for T-032/T-033. Because `core/attenuation` was not touched, no
  Node-loader regression test was added beyond the tracked tests that already prove it (all 102
  pass, including `tests/property/attenuation.test.mjs` and `tests/integration/cry-03.test.mjs`).
- The fixed P0 path allows one attenuation hop (`FIXED_ATTENUATION_HOPS = 1`); deeper chains are
  refused (`hop-limit-exceeded`, T-102).
- A delegation authorization names origin, action and purpose only; field-level disclosure is
  `adapters/enforcement`'s (MED-03), so a labelled-field request at this door is always refused.
- `verifyAuthorization` takes `now` explicitly (no hidden clock); a missing or unparsable `now`
  refuses with `malformed-input` rather than opening an unbounded window.
- Unrelated work-in-progress files of the sibling Phase 2 tasks (T-022, T-024, T-025) were present
  in the worktree while this ran; their failing tests (`tests/integration/fc-02.test.mjs` at the
  time of writing) are not part of this slice and were not touched.
