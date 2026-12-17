# Phase 2 debts evidence — web-loadable attenuation core and the declared limits in the threat model

Date: 2026-12-17. Task: `odd/tasks/phase2-debts.md` (specs **S1**, **S2**, **S3**), closing the
Phase 2 declared debts recorded in `odd/tasks/phase2.md` L4/L6/L8 that are closable without Phase 3
work. Branch: `feat/phase2-debts` from `main` at `2480ba2`. No dependency added or modified (`[D5]`);
no runtime module byte edited (`[D3]`); `vendor/runtime/**`, `scenario/*/runtime/**` and `functions/`
untouched.

## T1 — web-neutral `core/attenuation` (commit `ff0767e`)

`core/attenuation/digest.js` (pure-JS sha256/base64url/utf8), `core/attenuation/biscuit-core.js` (the
wasm factory + binding) and `core/attenuation/index.js` off `node:crypto` and `Buffer`; the only Node
entry is `core/attenuation/biscuit.js`, which still reads the installed `.wasm` with `node:fs`; the
certificate in `adapters/key-lifecycle/certificate.js` no longer depends on that Node entry. Every
public export keeps its signature and its output for existing inputs; `revocationDigest` and the chain
digests still equal Node `sha256`; one wasm instance per process is enforced by the factory. Stale
"Node-only today" LIMITS lines were updated at `adapters/delegation/index.js:51`,
`adapters/key-lifecycle/certificate.js:39`, `adapters/key-lifecycle/index.js:41` and
`adapters/key-lifecycle/README.md:53`.

Files: `core/attenuation/{digest.js,biscuit-core.js,biscuit.js,index.js}`,
`adapters/key-lifecycle/{certificate.js,index.js,README.md}`, `adapters/delegation/index.js`,
`tests/unit/{attenuation-web,attenuation-digest}.test.mjs`.

### Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

**RED — before the implementation:**

```
$ node --test tests/unit/attenuation-web.test.mjs tests/unit/attenuation-digest.test.mjs
# tests 5
# pass 2
# fail 3
exit code 1
```

The structural scan tripped on `node:crypto`/`node:fs` and `core/attenuation/biscuit-core.js` did not
exist.

**GREEN — after the implementation:**

```
$ node --test tests/unit/attenuation-web.test.mjs tests/unit/attenuation-digest.test.mjs
# tests 5
# pass 5
# fail 0
exit code 0
```

**Regression and independence:**

```
$ node --test tests/unit/*.test.mjs tests/integration/*.test.mjs tests/property/*.test.mjs
# tests 187
# pass 187
# fail 0
exit code 0

$ node scripts/conformance.mjs
42/42
exit code 0

$ git status --short -- vendor/runtime scenario functions
(empty)
```

**Differential check:** against a `git archive` copy of `2480ba2` in a `mktemp -d` directory, 25
deterministic output lines were identical: `verifyChain` claims, `permittedSet`, `capabilityId`,
`revocationDigest` (including a multibyte input), `attenuate` + claims, the widening refusal, malformed
inputs, status active/revoked, and 12 fixed base64url decoder inputs (including `=`-padded and
non-canonical forms). Ed25519 signature bytes are randomized by the library and were excluded from the
comparison.

## T2 — the declared limits in `docs/threat-model.md` (this docs commit)

`docs/threat-model.md` §8 gains a subsection right after the `[L#]` limits table,
"Declared limits recorded in evidence, not numbered in plan.md §6.6.3", because plan.md §6.6.3 is the
source of `[L#]` ids and has none for these limits — no `[L#]` is invented. It states, in the evidence's
own wording:

- from `docs/evidence/T-027-concurrency.md` (MED-07): the snapshot is **per install** (one `Engine`
  instance and its fetch wrapper; two installs do not share state); the revocation list is bounded to
  512 entries and matches exactly (no patterns, no prefixes) on the five request fields, never a payload
  value; the storage guard of `adapters/enforcement/channels.js` keeps its own install-time policy
  snapshot, with MED-07 asserted on the mediation surfaces (`open`, `engine.resolveRemote`,
  `globalThis.fetch`, redirect hops);
- from `docs/evidence/T-028-key-lifecycle.md` and `adapters/key-lifecycle/README.md`: the storage guard
  wraps the objects it is handed (`[L5]`/`[L19]`); a storage API outside them is not intercepted,
  though the custody rule still keeps the key a non-extractable `CryptoKey`.

### Observed structural check

```
$ grep -n -E "per install|512 entries|install-time policy snapshot|storage guard wraps" docs/threat-model.md
240:- **State snapshot (MED-07, `docs/evidence/T-027-concurrency.md`).** The snapshot is **per install**
242:  is bounded to 512 entries and matches exactly (no patterns, no prefixes) on the five request fields
244:  storage guard of `adapters/enforcement/channels.js` keeps its own install-time policy snapshot;
248:  The storage guard wraps the objects it is handed (`[L5]`/`[L19]`); a storage API outside them is not
```

## S3 — no Phase 3 here

No `odd/tasks/phase3.md`, no task row for T-030/T-032/T-033/T-035/T-043, no change under `scenario/` or
`functions/`. Closure recorded in `odd/tasks/phase2.md` L11.

## Debts that stay open

The debts not closable without Phase 3 work stay open for their named tasks: the llm-guard render-sink
wiring (Phase 3), the fail-closed non-JSON body rule, the deployed certificate endpoint and publisher
root key in the platform secret store (T-035), the open `[L#]` limits and the limits recorded in T2
(`docs/threat-model.md` §8).

## Native review (Receipt-driven development on)

Range `main..a086e53`, tier high (escalated item 3), frozen 742 original changed lines, lineage
`review-8c7cbef7587e2cbb`, four lenses plus the refuter: one CRITICAL correction finding `R2-001`
(`core/attenuation/biscuit-core.js:53-62`: the one-instance guard was a check-then-act across an
await) and nine non-blocking advisory findings. Correction plan: 80 diff lines of the frozen 200
budget. Correction commit `a086e53` (41 diff lines): one state variable with a `BINDING` sentinel,
synchronous claim before the first await, release on throw; concurrent-bind assertion in
`tests/unit/attenuation-web.test.mjs` (RED 3 pass / 1 fail, exit 1 → GREEN focused 7/7, suite
189/189, conformance 42/42, exit 0). The targeted validator approved and the
`acknowledge-approved` continuation burned the authority; delivery is ordinary repository policy
and this record commit is docs-only beyond the approved candidate `a086e53`.
