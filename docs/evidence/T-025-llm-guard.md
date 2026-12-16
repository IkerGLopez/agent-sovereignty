# T-025 evidence — LLM guard adapter (`adapters/llm-guard`), spec S6

Date: 2026-12-16. Task: plan T-025 (`plan.md:1599`), spec **S6** of `odd/tasks/phase2.md`.
Branch: `feat/phase2-adapters` (T-020 `65e09c9`, T-021 `625c8ed`). No commit, no push, no
dependency added or modified (`[D5]`).

## What was built

`adapters/llm-guard/index.js` wraps the `chat` method of the reachable runtime `LlmClient`
instances — `engine.top.llm` (after the engine's own `loadTop`, or immediately when the top is
already loaded) and every `Session.llm` through `engine.registry.set` / `registry.get` — and
never edits a runtime module byte (`[O1]`).

| Point | What the guard does | Requirement |
| --- | --- | --- |
| `LlmClient.chat` (via `engine.top.llm`, `Session.llm`) | Caps the context (`maxMessages`, `maxTotalChars`), runs the `core/vault` `redactHistory` pass over the messages, then scans the outgoing prompt for every labelled literal the guard knows and re-runs the redaction pass to prove idempotence. A surviving literal, an unusable literal declaration or an unparsable prompt throws `LlmGuardRefusal` with a receipt; the model is never called | LLM-01, LLM-03, ADV-LLM-01, ADV-LLM-03 |
| The same wrapper | Builds the model context from the caller's `{ field, ref, predicate? }` entries: `core/vault` `serialiseContext` (ref token, field, type, shape) and `core/vault` `minimise` (predicate/range). The block is a separate `system` message after the runtime's system prompt, never concatenated with untrusted history | LLM-01, LLM-04 |
| The same wrapper | Mediates each context field for disclosure to the provider (`operation: "infer"`, provider origin) and omits a refused field with a receipt; mediates the prompt as a whole with the label names it carries (context fields, redacted references in history, conversation label) and refuses anything other than `allow` | LLM-05, SEC-LLM-05 |
| The same wrapper | Labels the model output `join(context label, labelOf(output))` via `core/vault` `inheritLabel` (tool-call contributors joined too), returns it on `result.label` and joins it into the guard's conversation label so no later call treats model text as unlabelled | LLM-03, ADV-LLM-03 |
| `renderSink(text, sinkRequest, context, sinkPolicy?)` | Substitutes each `ref:` token through `core/vault` `render`, i.e. only after an `allow` at the sink from `core/policy`; a refused or unknown reference stays a token with a receipt that carries no value | LLM-01 |

Policy delegation: the declaration is read through `adapters/policy-source`
(`loadPolicy({ manifest, network })`, our additive `sovereign_policy` key) and every decision is
`core/policy` `mediate()`; the guard never re-implements a matcher or a decision. Deny by
default: unknown provider origin, unparsable prompt/context entry, unknown reference, an empty
or missing intent and any adapter error are refusals. Records (`prompts`, `refusals`,
`outputLabels`, `renders`) carry reason codes, label names, field names, reference tokens and
intents only (INV-13).

Provider recipient (LLM-05): `PROVIDER_RECIPIENT` declares the provider a `declared-recipient`
under `same-policy-as-any-destination` with `retention: "contractual-only"` and
`architecturallyVerifiable: "local-inference-only"`; `adapters/llm-guard/README.md` states that
retention is contractual only and `docs/threat-model.md:23` already lists the provider as a
recipient.

Exported API: `LLM_GUARD_REASON_CODES`, `MODEL_CONTEXT_HEADER`, `PROVIDER_RECIPIENT`,
`LlmGuardRefusal`, `createLlmGuard(options)`, `installLlmGuard(engine, options)` (controller:
`vault`, `policySource`, `policy`, `intentId`, `store`, `wrapLlm`, `renderSink`,
`prepareContext`, `prompts`, `refusals`, `outputLabels`, `renders`, `installed`, `uninstall()`).
Install is idempotent per engine instance (INV-14).

## Files

| File | Content |
| --- | --- |
| `adapters/llm-guard/index.js` | The LLM guard adapter (new) |
| `adapters/llm-guard/README.md` | Declared recipient, contractual retention, declared limits (new) |
| `tests/integration/helpers/llm-guard-prompts.mjs` | Captured-prompt helpers over the unmodified T-021 mediation harness (new) |
| `tests/integration/adv-llm-01.test.mjs` | **ADV-LLM-01** (5 tests): reference-only prompt for a repeat request, render-sink substitution, `engine.top.llm`/`Session.llm` install + idempotency + byte-identical runtime tree + uninstall, context cap and separated system prompt, frozen reason codes |
| `tests/integration/adv-llm-03.test.mjs` | **ADV-LLM-03** (4 tests): output inherits the context label join across turns, contributor join and conversation-label accumulation, tool-result literal redacted to a reference token, unredactable literal/unusable literals/parsable-shape refusals with zero model requests and unchanged storage |
| `tests/unit/sec-llm-05.test.mjs` | **SEC-LLM-05** (4 tests): declaration (threat model + README + `PROVIDER_RECIPIENT`), refused field holds no value in the captured prompt, prompt with a refused label set refused and never sent, missing intent refused fail-closed |

`tests/integration/helpers/mediation-harness.mjs` was reused unmodified. No runtime module, no
scenario file and no `core/` file was changed.

## Observed runs

Working directory: repository root. Runner: Node v22.23.1 built-in `node --test`.

### RED — before `adapters/llm-guard/index.js` existed

```
$ node --test tests/integration/adv-llm-01.test.mjs tests/integration/adv-llm-03.test.mjs tests/unit/sec-llm-05.test.mjs
code: 'ERR_MODULE_NOT_FOUND'
url: 'file:///.../adapters/llm-guard/index.js'
1..3
# tests 3
# pass 0
# fail 3
exit code 1
```

### GREEN — acceptance tests

```
$ node --test tests/integration/adv-llm-01.test.mjs tests/integration/adv-llm-03.test.mjs tests/unit/sec-llm-05.test.mjs
1..13
# tests 13
# pass 13
# fail 0
exit code 0
```

Per file: `adv-llm-01` 5/5, `adv-llm-03` 4/4, `sec-llm-05` 4/4.

### PRESERVE — existing suites and conformance

```
$ node --test $(git ls-files 'tests/unit/*.test.mjs' 'tests/integration/*.test.mjs' 'tests/property/*.test.mjs') \
    tests/integration/adv-llm-01.test.mjs tests/integration/adv-llm-03.test.mjs tests/unit/sec-llm-05.test.mjs
1..100
# tests 100
# pass 100
# fail 0
exit code 0

$ node scripts/conformance.mjs
OK: 42/42 checks passed
exit code 0

$ git status --short -- vendor/runtime 'scenario/*/runtime'
(empty)
```

The change adds new files only: no existing command, option, parser or helper was touched, so the
differential regression check does not apply.

Note on the worktree: other tasks of this phase (T-022, T-023, T-024) are being written
concurrently in the same checkout; an unfiltered `tests/**` run also picks up their in-flight
files (`tests/integration/fc-02.test.mjs` failed with `adapters/fail-closed/index.js` missing
during this run). Those files are outside this task's edit surfaces and were not modified.

## Spec coverage (S6 / T-025)

| Item | Status | Where |
| --- | --- | --- |
| **S6** — LLM guard adapter at the `engine.top.llm` wrapper, references at the render sink, capped and minimised context | covered | `adapters/llm-guard/index.js` |
| LLM-01 — labelled values never enter the model context; substituted at the sink after a policy check | covered | ADV-LLM-01 (prompt and render-sink tests) |
| LLM-03 — conservative label propagation; redaction pass; prompt with a labelled literal refused or redacted | covered | ADV-LLM-01, ADV-LLM-03 |
| LLM-05 — provider as declared recipient under the same disclosure policy; refused field holds no value; contractual retention stated | covered | SEC-LLM-05, `PROVIDER_RECIPIENT`, `adapters/llm-guard/README.md` |
| ADV-LLM-01, ADV-LLM-03, SEC-LLM-05 | pass | `tests/integration/adv-llm-01.test.mjs`, `tests/integration/adv-llm-03.test.mjs`, `tests/unit/sec-llm-05.test.mjs` |
| LLM-04 — context minimisation (predicates, capped history, separated system prompt) | covered incidentally by T-025's "cap and minimise context"; `UT-LLM-04` stays `tests/unit/vault.test.mjs` | ADV-LLM-01 cap/predicate assertions |
| LLM-02, LLM-06 (`UT-LLM-02`, `SEC-LLM-06`) | **not in this task** | T-017 (`core/vault`), later report task |

## Limits and gaps stated plainly

- A repository-root `README.md` does not exist and is outside this task's edit surfaces; the
  contractual-only retention statement and the provider recipient are stated in
  `adapters/llm-guard/README.md`, the adapter's own README, and `docs/threat-model.md:23,221`
  (`LLM-05`, `[L12]`).
- Labels do not track free text (`[L7]`, LLM-06): only literals of vault-stored values and of
  literals declared in `literals` are redacted. Inference from a predicate operand or field name
  and covert signalling by placeholder choice remain the named residual attacks (`[L13]`).
- `maxTotalChars` measures the serialised messages; the runtime's own system prompt is never
  dropped (only non-system messages are capped and truncated) and the context block is added
  after capping.
- A value literal used as an object key cannot be rewritten by `core/vault` `redactHistory`; the
  guard treats that as a surviving labelled literal and refuses the prompt (ADV-LLM-03 test).
- `renderSink` is the declared render sink of this adapter; wiring it into the page renderer of
  `scenario/*` is outside this task.
- The adversarial tests run the vendored runtime offline in Node at the integration level; the
  browser-side half lands with T-034.
