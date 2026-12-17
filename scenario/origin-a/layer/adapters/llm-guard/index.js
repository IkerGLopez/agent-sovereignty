// adapters/llm-guard — the LLM guard adapter over the reference runtime (spec S6 / T-025).
// Clauses: LLM-01 (plan.md:431), LLM-03 (plan.md:433), LLM-05 (plan.md:435); catalogue ADV-LLM-01
// (plan.md:1846), ADV-LLM-03 (plan.md:1847), SEC-LLM-05 (plan.md:1850). Contracts:
// docs/contracts.md rows `Adapter hook` (INV-14 — idempotent install, runtime module bytes
// unchanged, attaches only to the reachable instance surface) and `Label` (INV-1, INV-2);
// INV-4 (deny by default), INV-13 (observability records never carry a protected value).
//
// ---------------------------------------------------------------------------------------------
// WHAT THIS ADAPTER DOES
//
// It installs one wrapper on the `LlmClient` chat method of the reachable runtime instances —
// `engine.top.llm` and every `Session.llm` — and never edits a runtime module byte ([O1]): the
// engine is reached through its own instance properties (`loadTop`, `registry.set`/`.get`) and
// the client through its own `chat` method. Nothing in `core/` imports this adapter
// (constitution.md §2.II); this adapter imports `core/` and `adapters/policy-source` only.
//
//   1. "No labelled literal in an outgoing prompt" (LLM-01, LLM-03). Before the request leaves:
//        - the context is capped (history messages beyond `maxMessages` are dropped, an oversized
//          prompt is truncated at `maxTotalChars`), then
//        - a redaction pass (`core/vault` `redactHistory`) replaces every literal of a labelled
//          vault value with its opaque reference token and every declared labelled literal with
//          the redaction marker, and
//        - the outgoing prompt is scanned for every labelled literal the guard knows, and the
//          redaction pass is re-run to prove it is idempotent. A labelled literal that survived
//          (for example in an object key) or an unusable literal declaration refuses the prompt:
//          `LlmGuardRefusal` is thrown, a receipt is recorded and the model is never called.
//   2. The model sees references and predicates only (LLM-01, LLM-04). The caller declares its
//      context (`{ field, ref, predicate? }`); the guard serialises each permitted reference
//      through `core/vault` `serialiseContext` (ref token, field, type, shape — no value) and
//      each minimised field through `core/vault` `minimise` (a predicate or range). The block is
//      a separate `system` message after the runtime's own system prompt, never concatenated with
//      untrusted history. A field whose policy decision for the provider is not `allow` is
//      omitted with a receipt (LLM-05: the provider is a recipient under the same disclosure
//      policy, never a way around it). The prompt as a whole is mediated for `infer` at the
//      provider origin with the label names it carries (context fields, redacted references in
//      history, and the conversation label); any decision other than `allow` refuses the prompt.
//   3. Conservative label propagation (LLM-03). The model's output is labelled
//      `join(context label, labelOf(output))` through `core/vault` `inheritLabel`; the label is
//      carried on the returned result (`result.label`, a frozen array of label names) and joined
//      into the guard's conversation label, so a later call never treats model text as
//      unlabelled. `toolCalls` contributors are joined as well.
//   4. The render sink (LLM-01). `renderSink(text, sinkRequest, context, sinkPolicy?)` substitutes
//      each `ref:` token of the text through `core/vault` `render`, i.e. only after an `allow`
//      decision at the sink from `core/policy`. A refused or unknown reference stays a token and
//      produces a receipt; the value is never substituted and never recorded.
//
// POLICY DELEGATION. The declaration is read through `adapters/policy-source`
// (`loadPolicy({ manifest, network })`, our additive `sovereign_policy` key); every decision is
// `core/policy` `mediate()`. The guard builds the request and enforces the result; it never
// re-implements a matcher or a decision. A refused declaration reaches `mediate()` as `null` and
// refuses every prompt (`unparsable-input`).
//
// DENY BY DEFAULT. Unknown provider origin, unparsable prompt or context entry, unknown reference,
// a refused or mismatched policy decision, an empty or missing intent and any adapter error are
// refusals, never passthroughs (constitution.md §2.V).
//
// LIMITS (declared, not hidden):
//   - Labels do not track free text ([L7], LLM-06): only literals of values stored in the vault or
//     declared in `literals` are redacted. Inference from a predicate operand or a field name and
//     covert signalling by placeholder choice are the named residual attacks ([L13]).
//   - `maxTotalChars` measures the serialised messages; the runtime's own system prompt is never
//     dropped (only non-system messages are capped and truncated) and the model context block is
//     added after capping.
//   - The provider is a recipient under the same disclosure policy; local inference is the only
//     architecturally verifiable option and provider retention terms are contractual only
//     (LLM-05, `[L12]`).
//   - Redaction covers the values a caller stored through this guard's vault (or supplied to it);
//     the idempotence pass covers every labelled record of a caller-supplied vault. A value
//     literal used as an object KEY cannot be rewritten by `redactHistory`; the scan catches it
//     and refuses the prompt instead.
// ---------------------------------------------------------------------------------------------

import { EMPTY, join, label, labelOf } from "../../core/labels/index.js";
import { mediate } from "../../core/policy/index.js";
import { createVault } from "../../core/vault/index.js";
import { loadPolicy } from "../policy-source/index.js";

/** The reason codes this adapter returns for its own envelope refusals (frozen, stable). */
export const LLM_GUARD_REASON_CODES = Object.freeze({
  LABELLED_LITERAL_IN_PROMPT: "llm-labelled-literal-in-prompt",
  PROMPT_UNPARSABLE: "llm-prompt-unparsable",
  UNKNOWN_PROVIDER: "llm-unknown-provider",
  ADAPTER_ERROR: "llm-guard-adapter-error",
});

/** The header of the model context message: references and predicates only, never a value. */
export const MODEL_CONTEXT_HEADER = "model context (references and predicates only):";

/**
 * The provider as a declared recipient subject to the same disclosure policy (LLM-05; threat
 * model 6.6.1). Provider retention terms are contractual only; local inference is the only
 * architecturally verifiable option.
 */
export const PROVIDER_RECIPIENT = Object.freeze({
  role: "declared-recipient",
  disclosurePolicy: "same-policy-as-any-destination",
  retention: "contractual-only",
  architecturallyVerifiable: "local-inference-only",
  threatModel: "docs/threat-model.md",
});

/** Bounded record lists: observability must not grow without limit. */
const MAX_RECORDS = 512;
const CAP_MARKER = " [capped]";
const DEFAULT_MAX_MESSAGES = 24;
const DEFAULT_MAX_TOTAL_CHARS = 24000;
const REF_TOKEN_PATTERN = /ref:[A-Za-z0-9_-]+/g;

/** Marks an engine instance this adapter is already installed on (INV-14 idempotency). */
const INSTALLED = Symbol.for("agent-sovereignty.llm-guard-installed");

/**
 * The refusal thrown when a prompt may not leave for the provider. It carries the reason code and
 * the sanitised receipt; neither the message nor the receipt holds a labelled value.
 */
export class LlmGuardRefusal extends Error {
  /** @param {object} receipt The frozen refusal receipt (reason code, labels, intent, field). */
  constructor(receipt) {
    const target = receipt.destinationOrigin || "unknown provider";
    super(`llm guard refused prompt: ${receipt.reasonCode} (${receipt.action} to ${target})`);
    this.name = "LlmGuardRefusal";
    this.code = "LLM_GUARD_REFUSED";
    this.reasonCode = receipt.reasonCode;
    this.receipt = receipt;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function freezeNames(names) {
  return Object.freeze(Array.isArray(names) ? [...names] : []);
}

function boundedPush(list, record) {
  list.push(record);
  if (list.length > MAX_RECORDS) list.shift();
}

/** The origin of a base URL, or null when it does not parse. */
function originOfUrl(value) {
  if (typeof value !== "string" || value.length === 0) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/** The serialised size of one message (0 when it cannot be serialised). */
function jsonLength(value) {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Cap the model context (LLM-04): keep every system message, keep the newest `maxMessages`
 * non-system messages, then drop or truncate older non-system messages until the serialised
 * prompt fits `maxTotalChars`. Never mutates the input messages.
 */
function capMessages(messages, maxMessages, maxTotalChars) {
  const system = [];
  const others = [];
  for (const message of messages) {
    if (message && typeof message === "object" && message.role === "system") system.push(message);
    else others.push(message);
  }
  const kept = others.slice(Math.max(0, others.length - maxMessages));
  let droppedMessages = others.length - kept.length;
  let total = [...system, ...kept].reduce((sum, message) => sum + jsonLength(message), 0);

  while (total > maxTotalChars && kept.length > 1) {
    const removed = kept.shift();
    total -= jsonLength(removed);
    droppedMessages += 1;
  }

  let truncated = 0;
  for (let pass = 0; pass < 8 && total > maxTotalChars; pass += 1) {
    let changed = false;
    for (let index = 0; index < kept.length && total > maxTotalChars; index += 1) {
      const message = kept[index];
      if (!message || typeof message !== "object" || typeof message.content !== "string") continue;
      const before = jsonLength(message);
      const excess = total - maxTotalChars;
      const allowed = Math.max(0, message.content.length - excess - CAP_MARKER.length);
      if (allowed >= message.content.length) continue;
      const replacement = { ...message, content: message.content.slice(0, allowed) + CAP_MARKER };
      kept[index] = replacement;
      total = total - before + jsonLength(replacement);
      truncated += 1;
      changed = true;
    }
    if (!changed) break;
  }

  return { messages: [...system, ...kept], droppedMessages, truncated };
}

/**
 * Create a guard: the vault, the policy and the message/render surface. `installLlmGuard` attaches
 * it to a runtime engine; `createLlmGuard` is the surface a test (or a non-engine host) wraps.
 *
 * @param {object} [options]
 * @param {object} [options.vault] A `core/vault` vault; created when absent.
 * @param {object} [options.policy] The declarative policy; otherwise read by `adapters/policy-source`.
 * @param {object} [options.manifest] The site manifest carrying our `sovereign_policy` key.
 * @param {object} [options.network] Optional network artifact carrying the declaration instead.
 * @param {object} [options.sinkPolicy] The policy used by `renderSink`; defaults to `policy`.
 * @param {string} [options.intentId] The attributable intent of this guard (INV-5); empty refuses.
 * @param {string} [options.providerOrigin] The provider origin; defaults to the LLM base URL's origin.
 * @param {Array<object>|Function} [options.context] The model context entries `{ field, ref, predicate? }`,
 *   or a function returning them for each call (per-call ephemeral context).
 * @param {Array<object>} [options.literals] Declared labelled literals `[{ value, labels }]`.
 * @param {number} [options.maxMessages] The history message cap (default 24).
 * @param {number} [options.maxTotalChars] The serialised prompt cap (default 24000).
 */
export function createLlmGuard(options = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError("createLlmGuard: options must be a plain object.");
  }
  const vault = options.vault === undefined || options.vault === null ? createVault() : options.vault;
  for (const method of ["store", "valueOf", "serialiseContext", "minimise", "render", "redactHistory", "inheritLabel"]) {
    if (!vault || typeof vault[method] !== "function") {
      throw new TypeError(`createLlmGuard: vault.${method} is required.`);
    }
  }
  const contextOption = options.context === undefined ? [] : options.context;
  if (!Array.isArray(contextOption) && typeof contextOption !== "function") {
    throw new TypeError("createLlmGuard: context must be an array or a function.");
  }
  const maxMessages = options.maxMessages === undefined ? DEFAULT_MAX_MESSAGES : options.maxMessages;
  const maxTotalChars = options.maxTotalChars === undefined ? DEFAULT_MAX_TOTAL_CHARS : options.maxTotalChars;
  for (const [name, value] of [["maxMessages", maxMessages], ["maxTotalChars", maxTotalChars]]) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new TypeError(`createLlmGuard: ${name} must be a positive integer.`);
    }
  }

  const intentId = typeof options.intentId === "string" ? options.intentId : "";

  // The declarative policy comes from adapters/policy-source; a refused declaration reaches
  // core/policy as `null`, which refuses every prompt with `unparsable-input` (INV-4/INV-6).
  const policySource =
    options.policy !== undefined
      ? Object.freeze({ ok: true, reasonCode: "policy-loaded", policy: options.policy })
      : loadPolicy({ manifest: options.manifest ?? null, network: options.network ?? null });
  const policy = policySource.ok ? policySource.policy : null;
  const defaultSinkPolicy = options.sinkPolicy === undefined ? policy : options.sinkPolicy;

  const providerOriginOption =
    options.providerOrigin === undefined ? undefined : originOfUrl(String(options.providerOrigin));

  const trackedLiterals = new Map(); // literal text -> { text, kind, field }
  const prompts = [];
  const refusals = [];
  const outputLabels = [];
  const renders = [];
  const wrapped = new Map(); // llm object -> { originalChat, hadOwn }
  let conversationLabel = EMPTY;

  function trackLiteral(text, kind, field) {
    if (typeof text !== "string" || text.length === 0) return;
    if (!trackedLiterals.has(text)) trackedLiterals.set(text, { text, kind, field: field ?? null });
  }

  function collectLeaves(value, out, seen) {
    if (typeof value === "string") {
      if (value.length > 0) out.push({ text: value, kind: "string" });
      return;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      out.push({ text: String(value), kind: "number" });
      return;
    }
    if (value === null || typeof value !== "object") return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value) collectLeaves(item, out, seen);
    } else {
      for (const key of Object.keys(value)) collectLeaves(value[key], out, seen);
    }
    seen.delete(value);
  }

  function trackStoredValue(value, fieldName) {
    const leaves = [];
    collectLeaves(value, leaves, new Set());
    for (const leaf of leaves) trackLiteral(leaf.text, leaf.kind, fieldName ?? null);
  }

  function trackDeclaredLiterals() {
    if (!Array.isArray(options.literals)) return;
    for (const literal of options.literals) {
      if (!isPlainObject(literal) || !("value" in literal)) continue;
      if (typeof literal.value === "string") trackLiteral(literal.value, "string", null);
      else if (typeof literal.value === "number" && Number.isFinite(literal.value)) {
        trackLiteral(String(literal.value), "number", null);
      }
    }
  }
  trackDeclaredLiterals();

  /** Store a labelled value in the vault (the existing store, kept whole) and track its literals. */
  function store(value, labels, fieldName) {
    const ref = vault.store(value, labels, fieldName);
    const record = vault.valueOf(ref);
    if (record.label.names.length > 0) trackStoredValue(record.value, record.fieldName);
    return ref;
  }

  /**
   * Scan the decoded redacted messages for a tracked literal (LLM-01): `JSON.stringify` escapes
   * quotes, backslashes and control characters, so a scan over the serialised form misses a
   * literal that carries them. Walking the decoded strings and object keys closes that gap.
   */
  function survivedLiteral(value) {
    if (typeof value === "string") return findLiteral(value);
    // A non-string JSON value (number, boolean, null) is rendered as text in the outgoing
    // prompt body: the scan checks that rendering too, like the serialised baseline did.
    if (typeof value === "number" || typeof value === "boolean") return findLiteral(String(value));
    if (value === null) return findLiteral("null");
    if (Array.isArray(value)) {
      for (const item of value) {
        const hit = survivedLiteral(item);
        if (hit) return hit;
      }
      return null;
    }
    if (value !== null && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        const keyHit = findLiteral(key);
        if (keyHit) return keyHit;
        const hit = survivedLiteral(item);
        if (hit) return hit;
      }
    }
    return null;
  }

  function findLiteral(text) {
    const literals = [...trackedLiterals.values()].sort((a, b) => b.text.length - a.text.length);
    for (const literal of literals) {
      if (literal.kind === "string") {
        if (text.includes(literal.text)) return literal;
      } else {
        const escaped = literal.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (new RegExp("(?<![0-9])" + escaped + "(?![0-9])").test(text)) return literal;
      }
    }
    return null;
  }

  function promptRefusal({ reasonCode, decision = "deny", labelsInvolved = [], intent, action = "chat", destinationOrigin = "", field = null }) {
    const receipt = Object.freeze({
      kind: "prompt-refused",
      decision,
      reasonCode,
      labelsInvolved: freezeNames(labelsInvolved),
      intentId: typeof intent === "string" ? intent : "",
      operation: "infer",
      action,
      destinationOrigin: typeof destinationOrigin === "string" ? destinationOrigin : "",
      field: field ?? null,
    });
    boundedPush(refusals, receipt);
    return new LlmGuardRefusal(receipt);
  }

  function contextRefusal({ decision, reasonCode, labelsInvolved = [], intent, field = null, destinationOrigin = "" }) {
    const receipt = Object.freeze({
      kind: "context-refused",
      decision,
      reasonCode,
      labelsInvolved: freezeNames(labelsInvolved),
      intentId: typeof intent === "string" ? intent : "",
      operation: "infer",
      action: "context-field",
      destinationOrigin: typeof destinationOrigin === "string" ? destinationOrigin : "",
      field: field ?? null,
    });
    boundedPush(refusals, receipt);
    return receipt;
  }

  /** The label names of every reference token present in a redacted message list. */
  function refLabelsOf(messages) {
    const names = new Set();
    let text;
    try {
      text = JSON.stringify(messages);
    } catch {
      return names;
    }
    for (const ref of String(text).match(REF_TOKEN_PATTERN) ?? []) {
      try {
        for (const name of vault.valueOf(ref).label.names) names.add(name);
      } catch {
        // An unknown token is not a labelled value.
      }
    }
    return names;
  }

  /**
   * Reduce the declared context to references and predicates for the provider (LLM-01, LLM-04):
   * each field is mediated for disclosure to the provider first, and a field the provider may not
   * receive is omitted with a receipt (LLM-05).
   */
  function prepareContext(entries, providerOrigin) {
    const references = [];
    const predicates = [];
    const includedRefs = [];
    const contextLabelNames = new Set();
    if (!Array.isArray(entries)) return { references, predicates, includedRefs, contextLabelNames: [] };

    for (const entry of entries) {
      if (!isPlainObject(entry) || typeof entry.ref !== "string") {
        contextRefusal({
          decision: "deny",
          reasonCode: LLM_GUARD_REASON_CODES.PROMPT_UNPARSABLE,
          intent: intentId,
          field: isPlainObject(entry) && typeof entry.field === "string" ? entry.field : null,
          destinationOrigin: providerOrigin || "",
        });
        continue;
      }
      let record = null;
      try {
        record = vault.valueOf(entry.ref);
      } catch {
        record = null;
      }
      const field = typeof entry.field === "string" ? entry.field : (record && record.fieldName) || null;
      if (record === null) {
        contextRefusal({
          decision: "deny",
          reasonCode: "vault-unknown-reference",
          intent: intentId,
          field,
          destinationOrigin: providerOrigin,
        });
        continue;
      }
      const fieldLabelNames = record.label.names;
      const disclosure = mediate(policy, {
        operation: "infer",
        destinationOrigin: providerOrigin,
        action: "context-field",
        purpose: "infer",
        labels: [...fieldLabelNames],
        intentId,
      });
      if (disclosure.decision !== "allow") {
        contextRefusal({
          decision: disclosure.decision,
          reasonCode: disclosure.reasonCode,
          labelsInvolved: disclosure.labelsInvolved,
          intent: disclosure.intentId,
          field,
          destinationOrigin: providerOrigin,
        });
        continue;
      }
      if (entry.predicate !== undefined) {
        try {
          const minimised = vault.minimise([{ field, ref: entry.ref }], entry.predicate);
          for (const item of minimised) predicates.push(item);
        } catch {
          contextRefusal({
            decision: "deny",
            reasonCode: LLM_GUARD_REASON_CODES.PROMPT_UNPARSABLE,
            labelsInvolved: fieldLabelNames,
            intent: intentId,
            field,
            destinationOrigin: providerOrigin,
          });
          continue;
        }
      } else {
        try {
          const serialised = vault.serialiseContext([
            typeof entry.field === "string" ? { ref: entry.ref, field: entry.field } : { ref: entry.ref },
          ]);
          for (const item of serialised) references.push(item);
        } catch {
          contextRefusal({
            decision: "deny",
            reasonCode: LLM_GUARD_REASON_CODES.PROMPT_UNPARSABLE,
            labelsInvolved: fieldLabelNames,
            intent: intentId,
            field,
            destinationOrigin: providerOrigin,
          });
          continue;
        }
      }
      includedRefs.push(entry.ref);
      for (const name of fieldLabelNames) contextLabelNames.add(name);
    }
    return { references, predicates, includedRefs, contextLabelNames: [...contextLabelNames] };
  }

  function providerOriginFor(llm) {
    if (providerOriginOption !== undefined) return providerOriginOption;
    return originOfUrl(llm && llm.baseUrl);
  }

  /**
   * Guard one outgoing model request: cap, redact, refuse any surviving labelled literal, attach
   * the references-and-predicates context, mediate the disclosure to the provider, call the
   * original chat, and label the output conservatively.
   */
  async function runGuardedChat(llm, originalChat, request) {
    const providerOrigin = providerOriginFor(llm);
    if (!providerOrigin) {
      throw promptRefusal({
        reasonCode: LLM_GUARD_REASON_CODES.UNKNOWN_PROVIDER,
        intent: intentId,
        destinationOrigin: "",
      });
    }
    if (!isPlainObject(request) || !Array.isArray(request.messages)) {
      throw promptRefusal({
        reasonCode: LLM_GUARD_REASON_CODES.PROMPT_UNPARSABLE,
        intent: intentId,
        destinationOrigin: providerOrigin,
      });
    }
    const model = typeof request.model === "string" ? request.model : null;
    const redactOptions = options.literals === undefined ? undefined : { literals: options.literals };

    // 1. Redaction pass over the whole history first (LLM-03): a labelled literal becomes its
    //    reference token before any cap can cut it in half and leak a fragment.
    let fullRedacted;
    try {
      fullRedacted = vault.redactHistory(request.messages, redactOptions);
    } catch {
      throw promptRefusal({
        reasonCode: LLM_GUARD_REASON_CODES.ADAPTER_ERROR,
        intent: intentId,
        destinationOrigin: providerOrigin,
      });
    }

    // 2. Cap the context (LLM-04) over the redacted history.
    const capped = capMessages(fullRedacted, maxMessages, maxTotalChars);
    const redacted = capped.messages;

    // 3. The invariant: no labelled literal in an outgoing prompt (LLM-01, LLM-03).
    let serialised;
    try {
      serialised = JSON.stringify(redacted) ?? "";
    } catch {
      throw promptRefusal({
        reasonCode: LLM_GUARD_REASON_CODES.PROMPT_UNPARSABLE,
        intent: intentId,
        destinationOrigin: providerOrigin,
      });
    }
    const survived = survivedLiteral(redacted);
    if (survived) {
      throw promptRefusal({
        reasonCode: LLM_GUARD_REASON_CODES.LABELLED_LITERAL_IN_PROMPT,
        intent: intentId,
        destinationOrigin: providerOrigin,
        field: survived.field,
      });
    }
    try {
      const secondPass = JSON.stringify(vault.redactHistory(redacted, redactOptions)) ?? "";
      if (secondPass !== serialised) {
        throw promptRefusal({
          reasonCode: LLM_GUARD_REASON_CODES.LABELLED_LITERAL_IN_PROMPT,
          intent: intentId,
          destinationOrigin: providerOrigin,
        });
      }
    } catch (error) {
      if (error instanceof LlmGuardRefusal) throw error;
      throw promptRefusal({
        reasonCode: LLM_GUARD_REASON_CODES.ADAPTER_ERROR,
        intent: intentId,
        destinationOrigin: providerOrigin,
      });
    }

    // 4. The model context: references and predicates only (LLM-01, LLM-04).
    let entries;
    try {
      entries = typeof contextOption === "function" ? contextOption({ model, providerOrigin }) : contextOption;
    } catch {
      throw promptRefusal({
        reasonCode: LLM_GUARD_REASON_CODES.ADAPTER_ERROR,
        intent: intentId,
        destinationOrigin: providerOrigin,
      });
    }
    const prepared = prepareContext(entries === undefined ? [] : entries, providerOrigin);

    // 5. The prompt's label: declared context labels, the labels of the reference tokens the
    //    redacted history carries, and the conversation label (model text is never unlabelled).
    const labelNames = new Set([...prepared.contextLabelNames, ...refLabelsOf(fullRedacted), ...conversationLabel.names]);
    const promptLabel = label(labelNames);

    const disclosure = mediate(policy, {
      operation: "infer",
      destinationOrigin: providerOrigin,
      action: "chat",
      purpose: "infer",
      labels: [...promptLabel.names],
      intentId,
    });
    if (disclosure.decision !== "allow") {
      throw promptRefusal({
        decision: disclosure.decision,
        reasonCode: disclosure.reasonCode,
        labelsInvolved: disclosure.labelsInvolved,
        intent: disclosure.intentId,
        destinationOrigin: providerOrigin,
      });
    }

    // 6. The context block is a separate system message after the runtime's own system prompt,
    //    never concatenated with untrusted history (LLM-04).
    const guardedMessages = redacted.slice();
    if (prepared.references.length > 0 || prepared.predicates.length > 0) {
      const block = {
        role: "system",
        content:
          MODEL_CONTEXT_HEADER +
          "\n" +
          JSON.stringify({ references: prepared.references, predicates: prepared.predicates }),
      };
      let insertAt = 0;
      while (insertAt < guardedMessages.length && guardedMessages[insertAt] && guardedMessages[insertAt].role === "system") {
        insertAt += 1;
      }
      guardedMessages.splice(insertAt, 0, block);
    }

    const guardedRequest = { ...request, messages: guardedMessages };
    boundedPush(
      prompts,
      Object.freeze({
        kind: "prompt-guarded",
        model,
        providerOrigin,
        intentId: disclosure.intentId,
        decision: disclosure.decision,
        reasonCode: disclosure.reasonCode,
        labels: freezeNames(promptLabel.names),
        references: Object.freeze(prepared.references.map((entry) => entry)),
        predicates: Object.freeze(prepared.predicates.map((entry) => entry)),
        capped: Object.freeze({ droppedMessages: capped.droppedMessages, truncated: capped.truncated }),
        messageCount: guardedMessages.length,
      }),
    );
    conversationLabel = join(conversationLabel, promptLabel);

    // 7. The outgoing prompt, then conservative label propagation on the output (LLM-03).
    const result = await originalChat.call(llm, guardedRequest);

    const output = result && typeof result === "object" ? result : null;
    let outputLabel;
    try {
      outputLabel = vault.inheritLabel([...prepared.includedRefs, { labels: promptLabel.names }], output ? output.content : "");
      if (output) outputLabel = join(outputLabel, labelOf(output.toolCalls, "toolCalls"));
    } catch {
      outputLabel = join(promptLabel, labelOf(output ? output.content : "", "output"));
    }
    conversationLabel = join(conversationLabel, outputLabel);
    boundedPush(
      outputLabels,
      Object.freeze({
        kind: "output-labelled",
        labels: freezeNames(outputLabel.names),
        contextLabels: freezeNames(promptLabel.names),
        intentId: disclosure.intentId,
        providerOrigin,
        model,
      }),
    );
    if (!output) return result;
    return { ...output, label: freezeNames(outputLabel.names) };
  }

  /** Wrap the `chat` method of one `LlmClient` instance (never a module binding). */
  function wrapLlm(llm) {
    if (!llm || typeof llm !== "object") return llm;
    if (wrapped.has(llm)) return llm;
    const originalChat = llm.chat;
    if (typeof originalChat !== "function") return llm;
    const hadOwn = Object.hasOwn(llm, "chat");
    llm.chat = function guardedChat(request) {
      return runGuardedChat(llm, originalChat, request);
    };
    wrapped.set(llm, { originalChat, hadOwn });
    return llm;
  }

  /** Restore every wrapped `chat` method (used by `uninstall`). */
  function unwrapLlms() {
    for (const [llm, record] of wrapped) {
      if (record.hadOwn) llm.chat = record.originalChat;
      else delete llm.chat;
    }
    wrapped.clear();
  }

  /**
   * The render sink (LLM-01): substitute each reference token of a rendered text through
   * `core/vault` `render`, i.e. only after an `allow` decision at the sink from `core/policy`.
   */
  function renderSink(text, sinkRequest, context, sinkPolicy) {
    const policyForSink = sinkPolicy === undefined ? defaultSinkPolicy : sinkPolicy;
    const refused = [];
    const substituted = [];
    const sinkIntent =
      isPlainObject(sinkRequest) && typeof sinkRequest.intentId === "string" ? sinkRequest.intentId : "";
    if (typeof text !== "string") {
      const receipt = Object.freeze({
        kind: "render-refused",
        ref: null,
        decision: "deny",
        reasonCode: LLM_GUARD_REASON_CODES.PROMPT_UNPARSABLE,
        policyReasonCode: null,
        labelsInvolved: freezeNames([]),
        intentId: sinkIntent,
      });
      boundedPush(renders, receipt);
      return Object.freeze({ text: "", substituted: Object.freeze([]), refused: Object.freeze([receipt]) });
    }
    let out = text;
    const refs = [...new Set(text.match(REF_TOKEN_PATTERN) ?? [])];
    for (const ref of refs) {
      let result = null;
      try {
        result = vault.render(ref, policyForSink, sinkRequest, context);
      } catch {
        result = null;
      }
      if (result && result.substituted === true) {
        const value = result.value;
        const rendered = typeof value === "string" ? value : typeof value === "number" ? String(value) : JSON.stringify(value);
        out = out.split(ref).join(rendered);
        substituted.push(ref);
        boundedPush(
          renders,
          Object.freeze({
            kind: "render-substituted",
            ref,
            label: freezeNames(result.valueLabel),
            decision: "allow",
            reasonCode: result.mediation.reasonCode,
            intentId: result.mediation.intentId,
          }),
        );
      } else {
        const mediation = result && result.mediation ? result.mediation : null;
        const receipt = Object.freeze({
          kind: "render-refused",
          ref,
          decision: result ? result.decision : "deny",
          reasonCode: result ? result.reasonCode : LLM_GUARD_REASON_CODES.ADAPTER_ERROR,
          policyReasonCode: mediation && typeof mediation.reasonCode === "string" ? mediation.reasonCode : null,
          labelsInvolved: freezeNames(mediation ? mediation.labelsInvolved : []),
          intentId: mediation && typeof mediation.intentId === "string" ? mediation.intentId : "",
        });
        refused.push(receipt);
        boundedPush(renders, receipt);
      }
    }
    return Object.freeze({ text: out, substituted: Object.freeze(substituted), refused: Object.freeze(refused) });
  }

  return Object.freeze({
    vault,
    policySource,
    policy,
    intentId,
    store,
    wrapLlm,
    unwrapLlms,
    renderSink,
    prepareContext,
    prompts,
    refusals,
    outputLabels,
    renders,
  });
}

/**
 * Install the LLM guard on one runtime engine instance: wrap `engine.top.llm` (after `loadTop`
 * produces it, or immediately when it already exists) and every `Session.llm` through the
 * registry's `set`/`get`. Idempotent per engine instance (INV-14).
 *
 * @param {object} engine The reachable `Engine` instance (never a module binding).
 * @param {object} [options] The `createLlmGuard` options.
 * @returns {object} The guard controller: the guard surface plus `installed` and `uninstall()`.
 */
export function installLlmGuard(engine, options = {}) {
  if (!engine || typeof engine !== "object") {
    throw new TypeError("installLlmGuard: a runtime engine instance is required.");
  }
  const existing = engine[INSTALLED];
  if (existing && existing.installed) return existing;

  const guard = createLlmGuard(options);
  const registry = engine.registry;

  const hadOwnLoadTop = Object.hasOwn(engine, "loadTop");
  const originalLoadTop = engine.loadTop;
  if (typeof originalLoadTop === "function") {
    engine.loadTop = async function loadTop(...args) {
      const result = await originalLoadTop.apply(this, args);
      if (engine.top && engine.top.llm) guard.wrapLlm(engine.top.llm);
      return result;
    };
  }
  if (engine.top && engine.top.llm) guard.wrapLlm(engine.top.llm);

  let originalRegistrySet = null;
  let originalRegistryGet = null;
  let hadOwnSet = false;
  let hadOwnGet = false;
  if (registry && typeof registry.set === "function") {
    originalRegistrySet = registry.set;
    hadOwnSet = Object.hasOwn(registry, "set");
    registry.set = function set(origin, agentName, session) {
      if (session && session.llm) guard.wrapLlm(session.llm);
      return originalRegistrySet.call(this, origin, agentName, session);
    };
  }
  if (registry && typeof registry.get === "function") {
    originalRegistryGet = registry.get;
    hadOwnGet = Object.hasOwn(registry, "get");
    registry.get = function get(origin, agentName) {
      const session = originalRegistryGet.call(this, origin, agentName);
      if (session && session.llm) guard.wrapLlm(session.llm);
      return session;
    };
  }

  let installed = true;

  function uninstall() {
    if (!installed) return;
    installed = false;
    if (hadOwnLoadTop) engine.loadTop = originalLoadTop;
    else delete engine.loadTop;
    if (registry && originalRegistrySet) {
      if (hadOwnSet) registry.set = originalRegistrySet;
      else delete registry.set;
    }
    if (registry && originalRegistryGet) {
      if (hadOwnGet) registry.get = originalRegistryGet;
      else delete registry.get;
    }
    guard.unwrapLlms();
    if (engine[INSTALLED] === controller) delete engine[INSTALLED];
  }

  const controller = {
    ...guard,
    get installed() {
      return installed;
    },
    uninstall,
  };
  engine[INSTALLED] = controller;
  return controller;
}
