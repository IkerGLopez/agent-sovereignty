# adapters/llm-guard — the LLM guard over the reference runtime

Task T-025 (spec S6 of `odd/tasks/phase2.md`). Clauses: LLM-01 (`plan.md:431`), LLM-03
(`plan.md:433`), LLM-05 (`plan.md:435`); acceptance `ADV-LLM-01`, `ADV-LLM-03`, `SEC-LLM-05`.

## What it enforces

1. **No labelled literal in an outgoing prompt** (LLM-01, LLM-03). The guard wraps the `chat`
   method of the reachable `LlmClient` instances — `engine.top.llm` (after `loadTop`, or
   immediately when it already exists) and every `Session.llm` through `engine.registry.set` and
   `registry.get`. Before a request leaves it caps the context, runs the `core/vault`
   `redactHistory` pass (a literal of a labelled vault value becomes its opaque reference token),
   and scans the prompt for every labelled literal the guard knows. A literal that survived
   redaction (for example one used as an object key), an unusable literal declaration or an
   unparsable prompt refuses the prompt with `LlmGuardRefusal` and a receipt; the model is never
   called and no stored data changes.
2. **References and predicates only** (LLM-01, LLM-04). The caller declares context entries
   `{ field, ref, predicate? }`; each permitted field is serialised through `core/vault`
   `serialiseContext` (ref token, field, type, shape) or minimised through `core/vault` `minimise`
   (a predicate or range instead of a value). The block is a separate `system` message after the
   runtime's own system prompt, never concatenated with untrusted history. History beyond
   `maxMessages` is dropped and an oversized prompt is truncated at `maxTotalChars`.
3. **The provider is a declared recipient** (LLM-05, `[L12]`). A field the disclosure policy
   refuses the provider is omitted from the prompt with a receipt; the prompt as a whole is
   mediated for `infer` at the provider origin with the label names it carries, and any decision
   other than `allow` refuses it. The model provider is a declared recipient and trust boundary in
   `docs/threat-model.md` (6.6.1, `LLM-05`). **Provider retention is contractual only** — the
   retention terms are contractual only, never architecturally enforceable; local inference is the
   only architecturally verifiable option. A value placed in a prompt is disclosed to the provider
   (`[L12]`).
4. **Conservative label propagation** (LLM-03). The model output is labelled
   `join(context label, labelOf(output))` through `core/vault` `inheritLabel`; the label is carried
   on the returned result (`result.label`) and joined into the guard's conversation label, so no
   later call treats model text as unlabelled.
5. **The render sink** (LLM-01). `renderSink(text, sinkRequest, context, sinkPolicy?)` substitutes
   each `ref:` token of a rendered text through `core/vault` `render`: only an `allow` decision at
   the sink from `core/policy` substitutes a value. A refused or unknown reference stays a token
   and produces a receipt that holds no value.

## Installation

```js
import { installLlmGuard } from "./adapters/llm-guard/index.js";

const guard = installLlmGuard(engine, {
  policy,              // or manifest/network carrying the additive `sovereign_policy` key
  vault,               // optional core/vault vault; created when absent
  intentId: "intent-1",
  context: [{ field: "secret_score", ref }],
  sinkPolicy,          // optional; defaults to `policy`
});
```

`installLlmGuard` is idempotent per engine instance (INV-14), attaches only to reachable instance
surfaces and never edits a runtime module byte (`[O1]`). `createLlmGuard(options)` is the same
guard surface without an engine, for a host that wraps its own client with `guard.wrapLlm(llm)`.
`uninstall()` restores the original `chat` methods and instance properties.

## Declared limits

- Labels do not track free text (`[L7]`, LLM-06): only literals of stored vault values and of
  literals declared in `literals` are redacted. Inference from a predicate operand or a field
  name, and covert signalling by placeholder choice, are the named residual attacks (`[L13]`).
- `maxTotalChars` measures the serialised messages; the runtime's own system prompt is never
  dropped and the model context block is added after capping.
- Records (`prompts`, `refusals`, `outputLabels`, `renders`) carry reason codes, label names,
  field names, reference tokens and intents only — never a value (INV-13).
- A value literal used as an object key cannot be rewritten by `redactHistory`; the scan catches
  it and refuses the prompt instead of forwarding it.
