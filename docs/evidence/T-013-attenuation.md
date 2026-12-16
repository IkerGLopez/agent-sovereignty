# T-013 — attenuation operator (spec S4)

Task T-013 (plan.md T-013, spec S4 of `odd/tasks/phase1.md`): narrow-only authorizations, offline
chain verification, one fixed attenuation hop on the A→B→C path (`CRY-02`, `CRY-03`).

## Files

| File | What |
| --- | --- |
| `core/attenuation/index.js` | the operator: `mintAuthorization`, `capabilityId`, `revocationDigest`, `permittedSet`, `attenuate`, `verifyChain`, `status`, `ATTENUATION_REASON_CODES` |
| `core/attenuation/biscuit.js` | the one hand loader for `@biscuit-auth/biscuit-wasm` 0.6.0 (no bundler, `[D5]`) |
| `tests/property/attenuation.test.mjs` | `PT-ATT-01`, `PT-ATT-02`, `PT-ATT-03` (seeded generator) |
| `tests/integration/cry-03.test.mjs` | `IT-CRY-03`, offline in Node |

## Token model (Biscuit only, `TOKEN_FORMAT`, D-T009-2; no second format)

- authority block: `capability_id("<128-bit id>")`, `binding("<claim>", "<value>")` for every
  claim of `REQUIRED_AUTHORIZATION_CLAIMS` and optional `nbf`, and
  `grant("<origin>", "<action>", "<purpose>")` — the permitted set.
- hop block `i`: `hop(i, "<sha256 hex of block sources 0..i-1>")`, `narrowing(...)` with the
  narrowed permitted set, and optional `expires("<iso instant>")`.
- Reason codes (`ATTENUATION_REASON_CODES`, frozen, distinct from the trust-model codes except
  the shared `chain-invalid`): `widening-refused`, `chain-invalid`, `malformed-input`,
  `binding-missing`, `binding-invalid`, `capability-id-missing`, `capability-id-invalid`.
  A static guard refuses at import when any other code collides with a trust-model code.
- Every export is total and returns a frozen result; a refusal is an object, never a throw.

## Observed

| Command | Exit | Result |
| --- | --- | --- |
| `node --test tests/property/attenuation.test.mjs` | 0 | `# tests 3 / # pass 3 / # fail 0` |
| `node --test tests/integration/cry-03.test.mjs` | 0 | `# tests 5 / # pass 5 / # fail 0` |
| `node --test tests/property/*.test.mjs tests/unit/*.test.mjs tests/integration/*.test.mjs` | 0 | `# tests 43 / # pass 43 / # fail 0` (whole core suite at the time of writing) |

The delegated worker timed out after the two suites were green and before this evidence file was
written, so no RED transcript exists for T-013; the parent ran the two commands above and the
full suite and observed the results in the table.

## Coverage

- `PT-ATT-01` the resulting permitted set of every generated (authorization, narrowing) is a
  subset of the grantor's permitted set.
- `PT-ATT-02` no sequence of attenuations restores a removed right.
- `PT-ATT-03` a widening request is refused — not clamped — with `widening-refused` and a
  recordable refusal record (INV-8).
- `IT-CRY-03` offline: a chain that verifies is accepted, a hop that widens is refused,
  re-ordering or dropping a hop breaks verification, and a chain verified against another root
  key is refused.
- `status(authorization, list, now)` is the separate predicate of INV-9/INV-10: a digest in the
  list's entries is `revoked`, an absent, unparsable, `ttl`-less or stale list is `unknown`.

## Limits and open debt

- `core/attenuation` is **Node-only today**: `core/attenuation/biscuit.js` reads the installed
  `.wasm` with `node:fs` and `core/attenuation/index.js` uses `node:crypto`
  (`createHash`, `randomBytes`). The browser loader (T-023/T-033) and the Workers loader
  (T-032/T-035) are Phase 2's, built from the T-009 probe evidence; until then the browser/backend
  split of `IT-CRY-03` is not executed. `core/revocation`, `core/receipts` and the rest of the
  core stay platform-neutral.
- Receipt signing is not here: the `widening-refused` refusal is a plain recordable record;
  `core/receipts` (T-015) signs it.
- `FIXED_ATTENUATION_HOPS` is 1 (`CRY-02`): the operator appends one narrowing block; deeper
  chains are declared out of the P0 scope (T-102).
