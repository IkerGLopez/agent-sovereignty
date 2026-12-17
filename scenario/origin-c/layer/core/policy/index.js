// core/policy — synchronous deterministic mediation (spec S2 / T-011).
// Contracts: docs/contracts.md rows `PolicyDecision`, `MediationRequest`, `MediationResult` and
// invariants INV-3 (exactly one of the five decisions, never `undefined`), INV-4 (deny by
// default), INV-5 (attributable intent, label names only), INV-6 (pure, total, synchronous,
// deterministic; unparsable input -> deny), INV-7 (independent of receipt signing, RCP-01).
// Typedefs: `PolicyDecision`, `MediationRequest`, `MediationResult` in core/contracts.js.
//
// Pure ESM, zero external imports: no I/O, no clock, no randomness, no module-level mutable
// state, inputs never mutated. The only imports are the frozen decision list (`DECISIONS`) and
// the label lattice (`core/labels`); the lattice is never re-implemented here.
//
// ---------------------------------------------------------------------------------------------
// THE POLICY SHAPE (frozen for this module; `version` is `POLICY_VERSION = 1`)
//
//   policy = {
//     version: 1,                     // required, literal 1
//     rules: [ rule, ... ]            // required, ordered; an empty list denies everything
//   }
//
//   rule = {
//     match?: {                       // optional matcher; every present field must match
//       operation?: string,           //   exact string equality (===), never a pattern
//       destinationOrigin?: string,   //   exact string equality
//       action?: string,              //   exact string equality
//       purpose?: string,             //   exact string equality
//       labels?: string[]             //   request label names must be a SUBSET of these names
//     },                              //   (core/labels `leq`); `[]` matches only unlabelled requests
//     decision: "allow" | "deny" | "redact" | "require_consent" | "require_proof",  // exactly one
//     reasonCode?: string,            // optional non-empty override for the decision's default code
//     redactFields?: string[]         // required (non-empty string list) iff decision === "redact";
//                                     // the field names to redact; rejected on any other decision
//   }
//
// An omitted `match` matches every request. `"*"` is always a literal string or literal field
// name — never a wildcard or glob. The FIRST matching rule wins; no rule matches -> `deny`
// with `REASON_CODES.DEFAULT_DENY` (INV-4).
//
// Fail-closed strictness (INV-4/INV-6): the policy is validated on every call. An unknown key at
// policy level, rule level or inside `match` makes the policy unparsable and the request is
// denied with `REASON_CODES.UNPARSABLE_INPUT`, so a misspelled matcher field can never silently
// broaden a rule. The same holds for a rule whose `decision` is not one of `DECISIONS`, a
// non-string matcher value, a non-string-array `labels`, or a `redact` rule without
// `redactFields`.
//
// Request reading: `intentId` must be a non-empty string (INV-5 — a request without an
// attributable intent is denied). `labels` must be absent (treated as no names) or an array of
// label NAME strings: a request carrying anything else where a label name belongs (for example
// a label object or a value) is unparsable and denied, so no label value can reach the result.
// Request fields that no matcher inspects are never validated: a matcher simply does not match.
//
// `mediate(policy, request, context)` returns exactly
//   { decision, reasonCode, labelsInvolved, intentId }   (frozen; keys in that order)
// `labelsInvolved` holds label NAMES only, normalised through core/labels (sorted, unique,
// frozen): the request's label names joined with the label names the matched rule names; for
// the deny-by-default path, the request's label names only.
// `intentId` is the request's `intentId` when it is a non-empty string, otherwise the empty
// string (the result field is always a string).
// `context` is never read: no property of it is accessed, so a context carrying a signer (even a
// throwing signer or a throwing getter) cannot change the decision, the reason code, the labels
// or the intent (INV-7). Receipt signing is T-015's separate asynchronous step.
//
// Limits: `redactFields` is validated but not echoed in the result — the result shape is fixed
// to the four MediationResult fields, so applying a redaction reads the matched rule's
// `redactFields` from the policy (T-017). Multiple matching rules are not aggregated: the first
// match wins, by design. An outer try/catch keeps the function total, so a hostile object whose
// getter throws yields `deny` with `REASON_CODES.UNPARSABLE_INPUT` and an empty `intentId`.
// ---------------------------------------------------------------------------------------------

import { DECISIONS } from "../contracts.js";
import { EMPTY, join, label, leq } from "../labels/index.js";

/** The one policy version this module understands. */
export const POLICY_VERSION = 1;

/**
 * The reason codes this module returns itself (frozen, distinct, stable). A rule may supply its
 * own `reasonCode` instead of the decision's default; the module's own codes are all here.
 */
export const REASON_CODES = Object.freeze({
  DEFAULT_DENY: "default-deny",
  UNPARSABLE_INPUT: "unparsable-input",
  POLICY_ALLOW: "policy-allow",
  POLICY_DENY: "policy-deny",
  POLICY_REDACT: "policy-redact",
  POLICY_REQUIRE_CONSENT: "policy-require-consent",
  POLICY_REQUIRE_PROOF: "policy-require-proof",
});

/** The default reason code of each decision; frozen, derived from REASON_CODES. */
export const DEFAULT_REASON_CODE_BY_DECISION = Object.freeze({
  allow: REASON_CODES.POLICY_ALLOW,
  deny: REASON_CODES.POLICY_DENY,
  redact: REASON_CODES.POLICY_REDACT,
  require_consent: REASON_CODES.POLICY_REQUIRE_CONSENT,
  require_proof: REASON_CODES.POLICY_REQUIRE_PROOF,
});

/** The four request fields a matcher may constrain, plus `labels`. Frozen. */
export const MATCHER_FIELDS = Object.freeze([
  "operation",
  "destinationOrigin",
  "action",
  "purpose",
  "labels",
]);

const POLICY_KEYS = Object.freeze(["version", "rules"]);
const RULE_KEYS = Object.freeze(["match", "decision", "reasonCode", "redactFields"]);
const MATCH_STRING_FIELDS = Object.freeze(["operation", "destinationOrigin", "action", "purpose"]);

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function hasOnlyKeys(object, allowed) {
  return Object.keys(object).every((key) => allowed.includes(key));
}

/** The result record: four keys in a fixed order, frozen (INV-3, INV-5, INV-13). */
function resultOf(decision, reasonCode, labelValue, intentId) {
  return Object.freeze({
    decision,
    reasonCode,
    labelsInvolved: labelValue.names,
    intentId,
  });
}

/** The request's attributable intent: a non-empty string, otherwise "" (INV-5). */
function intentIdOf(request) {
  if (!isPlainObject(request)) return "";
  const intentId = request.intentId;
  return typeof intentId === "string" && intentId.length > 0 ? intentId : "";
}

/**
 * The request's label, normalised through core/labels. `null` means the recorded labels are not
 * a list of label names (unparsable: a label value is never accepted here).
 */
function requestLabelOf(request) {
  if (!isPlainObject(request)) return EMPTY;
  const raw = request.labels;
  if (raw === undefined) return EMPTY;
  if (!isStringArray(raw)) return null;
  return label(raw);
}

/** A validated matcher: `{ fields, label }` with `label === null` when no label names are named. */
function compileMatch(match) {
  if (match === undefined) return { fields: Object.freeze({}), label: null };
  if (!isPlainObject(match)) return null;
  if (!hasOnlyKeys(match, MATCHER_FIELDS)) return null;

  const fields = {};
  for (const key of MATCH_STRING_FIELDS) {
    const value = match[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return null;
    fields[key] = value;
  }
  let matchLabel = null;
  if (match.labels !== undefined) {
    if (!isStringArray(match.labels)) return null;
    matchLabel = label(match.labels);
  }
  return { fields: Object.freeze(fields), label: matchLabel };
}

/**
 * Validate one rule and return its compiled form, or `null` when the rule is unparsable.
 * `{ match:{fields,label}, decision, reasonCode }`.
 */
function compileRule(rule) {
  if (!isPlainObject(rule)) return null;
  if (!hasOnlyKeys(rule, RULE_KEYS)) return null;

  const decision = rule.decision;
  if (typeof decision !== "string" || !DECISIONS.includes(decision)) return null;

  let reasonCode = DEFAULT_REASON_CODE_BY_DECISION[decision];
  if (rule.reasonCode !== undefined) {
    if (typeof rule.reasonCode !== "string" || rule.reasonCode.length === 0) return null;
    reasonCode = rule.reasonCode;
  }

  if (decision === "redact") {
    if (!isStringArray(rule.redactFields) || rule.redactFields.length === 0) return null;
  } else if (rule.redactFields !== undefined) {
    return null;
  }

  const match = compileMatch(rule.match);
  if (match === null) return null;

  return Object.freeze({ match, decision, reasonCode });
}

/**
 * Validate the whole policy and compile its rules. `null` means the policy is unparsable; an
 * empty list is a valid, empty policy (deny by default).
 */
function compilePolicy(policy) {
  if (!isPlainObject(policy)) return null;
  if (!hasOnlyKeys(policy, POLICY_KEYS)) return null;
  if (policy.version !== POLICY_VERSION) return null;
  if (!Array.isArray(policy.rules)) return null;

  const rules = [];
  for (const rule of policy.rules) {
    const compiled = compileRule(rule);
    if (compiled === null) return null;
    rules.push(compiled);
  }
  return rules;
}

/** Every present matcher field must match; `"*"` is compared literally like any other string. */
function matches(rule, request, requestLabel) {
  const fields = rule.match.fields;
  for (const key of MATCH_STRING_FIELDS) {
    const expected = fields[key];
    if (expected === undefined) continue;
    if (request[key] !== expected) return false;
  }
  if (rule.match.label !== null && !leq(requestLabel, rule.match.label)) return false;
  return true;
}

function decide(policy, request) {
  const intentId = intentIdOf(request);
  const requestLabel = requestLabelOf(request);

  // INV-5: a request whose recorded labels are not label names is unparsable.
  if (requestLabel === null) {
    return resultOf("deny", REASON_CODES.UNPARSABLE_INPUT, EMPTY, intentId);
  }
  // INV-5: a request without an attributable intent is denied.
  if (intentId === "") {
    return resultOf("deny", REASON_CODES.UNPARSABLE_INPUT, requestLabel, "");
  }

  const rules = compilePolicy(policy);
  // INV-4 / INV-6: an unparsable or missing policy denies.
  if (rules === null) {
    return resultOf("deny", REASON_CODES.UNPARSABLE_INPUT, requestLabel, intentId);
  }

  // First matching rule wins.
  for (const rule of rules) {
    if (!matches(rule, request, requestLabel)) continue;
    const involved = rule.match.label === null ? requestLabel : join(requestLabel, rule.match.label);
    return resultOf(rule.decision, rule.reasonCode, involved, intentId);
  }

  // INV-4: no rule matched -> deny, with the request's label names.
  return resultOf("deny", REASON_CODES.DEFAULT_DENY, requestLabel, intentId);
}

/**
 * Mediate a request against a policy. Synchronous, pure, total and deterministic (INV-6); one of
 * the five decisions, never `undefined` (INV-3); deny by default (INV-4); independent of receipt
 * signing (INV-7).
 * @param {unknown} policy
 * @param {unknown} request
 * @param {unknown} [context] Never read (INV-7).
 * @returns {{ decision: string, reasonCode: string, labelsInvolved: readonly string[], intentId: string }}
 */
export function mediate(policy, request, context) {
  void context; // INV-7: no property of `context` is ever accessed.
  try {
    return decide(policy, request);
  } catch {
    // Totality net (INV-6): a hostile input whose getter or proxy throws denies.
    return resultOf("deny", REASON_CODES.UNPARSABLE_INPUT, EMPTY, "");
  }
}

// T-019: the write gate and the request-digest nonce binding (REV-09, RCP-08), same module surface.
export { WRITE_GATE_REASON_CODES, admitWrite, admitRead } from "./write-gate.js";
