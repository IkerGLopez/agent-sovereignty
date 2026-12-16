# T-014 — revocation predicates (spec S5)

Task T-014 (plan.md T-014, spec S5): static list from the issuing origin, publisher-declared `ttl`/`exp`, declared max-staleness policy profile, chain validity vs status at time T, fail-closed on unknown state, expiry and clock skew (`REV-01`…`REV-06`).

| File | What |
| --- | --- |
| `core/revocation/index.js` | `MAX_STALENESS_SECONDS`, `REVOCATION_REASON_CODES`, `checkExpiry`, `checkStatus`, `evaluate` |
| `tests/unit/revocation.test.mjs` | `UT-REV-01`, `UT-REV-04`, `UT-REV-06` (node:test, 3 tests) |
| `docs/decisions.md` | `D-T014-1` the declared max-staleness policy profile |

Platform-neutral pure ESM: imports only `core/crypto/trust-model.js`, no Node built-in module, no I/O, no implicit clock. `core/attenuation` is not imported — chain verification is injected as `verifyChain(authorization, rootKey)`, absent or failing → `chain-invalid`. Every export is total and returns a frozen result.

## Two predicates (INV-9), reported separately by `evaluate`

| Predicate | Result | Reason codes |
| --- | --- | --- |
| `chain` (injected chain validity + the authorization's own `exp`/`nbf`) | `{ok:true}` / `{ok:false, reasonCode}` | `chain-invalid`, `expired`, `not-yet-valid`, `exp-missing`, `malformed-input` |
| `status` (`checkStatus`: digest vs list at `now`) | `{ok:true, status:"active"}` / `{ok:false, reasonCode}` | `revoked`, `status-unknown`, `list-stale`, `list-ttl-missing`, `list-unreachable`, `list-malformed`, `list-issuer-mismatch` |

`evaluate` → `{chain, status, decision}`; `decision` is `allow` only when both pass (REV-04). `REVOCATION_REASON_CODES` is frozen and all distinct; `revoked`, `status-unknown`, `expired`, `not-yet-valid`, `chain-invalid` are the trust-model names (REV-01: the codes stay distinct).

## Staleness profile (our declared policy, not normative)

`MAX_STALENESS_SECONDS = 3600` (`D-T014-1`): the publisher's `ttl`/`next_update` comes first and this profile only caps it — past `issued_at + min(ttl, 3600 s)` beyond `CLOCK_SKEW_SECONDS` (120 s), past `next_update` beyond that skew, or a `serial` older than `lastSerial` is `list-stale`; a missing `ttl` is `list-ttl-missing` (REV-03, REV-08).

## Observed

| Command | Exit | Result |
| --- | --- | --- |
| `node --test tests/unit/revocation.test.mjs` (RED, test before the module) | 1 | `ERR_MODULE_NOT_FOUND` (`core/revocation/index.js`); `# tests 1 / # pass 0 / # fail 1` |
| same, after the first implementation | 1 | `# tests 3 / # pass 2 / # fail 1` — test error: an `exp` 1 s past is inside the 120 s skew and correctly accepted |
| `node --test tests/unit/revocation.test.mjs` (GREEN) | 0 | `# tests 3 / # pass 3 / # fail 0` |

## Coverage

- `UT-REV-01` verifying chain + revoked → `revoked`; fresh status + failed verifier → `chain-invalid`; the two codes are distinct and the results never collapse; both pass → `allow`.
- `UT-REV-04` unreachable, `ttl`-less, stale, rolled-back, malformed and third-party-issuer lists plus an absent digest/authorization each deny with their own code; missing `verifyChain` denies `chain-invalid`; `evaluate` is total on `undefined`/`null`/garbage, never an implicit allow.
- `UT-REV-06` expired authorization refused; `exp` at exactly the 120 s skew accepted, 1 ms outside refused; same for `nbf` (`not-yet-valid`), list `ttl`, `next_update` and the max-staleness cap over a longer publisher `ttl`; missing/unparsable `exp` refuses.

## Limits

- **List signature verification is T-018** (`verifyRevocationList`, REV-07/REV-08): no `signature` or pinned-key check and no fetch here; this module consumes a fetched list.
- `[L8]`/`[L15]`: a disconnected verifier cannot learn of a revocation it never sees; fail-closed costs availability — a dead static file denies everything (the accepted trade-off).
