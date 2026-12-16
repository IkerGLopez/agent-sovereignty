// Unit tests for core/vault — opaque-reference vault and conservative label propagation for the
// model context (spec S8 / T-017). Catalogue: UT-LLM-02, UT-LLM-04 (plan.md:1838-1839), plus
// LLM-01..LLM-04, LLM-06 (plan.md:431-436): sink refusal, history redaction, output label join.
// Contracts: docs/contracts.md rows Label (INV-1, INV-2), MediationResult (INV-3..INV-7).
// Runner: node --test tests/unit/vault.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { join, label, leq } from "../../core/labels/index.js";
import { REASON_CODES } from "../../core/policy/index.js";
import {
  DEFAULT_REDACTION_MARKER,
  VAULT_REASON_CODES,
  createVault,
} from "../../core/vault/index.js";

const VALUE_EMAIL = "ada.lovelace@example.org";
const VALUE_PHONE = "+34 600 111 222";
const VALUE_NOTE = "nested-secret-note";

function req(overrides = {}) {
  return {
    operation: "render",
    destinationOrigin: "https://render.example",
    labels: [],
    action: "quote",
    purpose: "render",
    intentId: "intent-render",
    payloadRef: "ref:payload",
    ...overrides,
  };
}

function policyOf(...rules) {
  return { version: 1, rules };
}

const ALLOW_POLICY = policyOf({ match: { operation: "render", action: "quote" }, decision: "allow" });
const LABELLED_ALLOW_POLICY = policyOf({
  match: { operation: "render", labels: ["pii"] },
  decision: "allow",
});
const UNLABELLED_ONLY_POLICY = policyOf({
  match: { operation: "render", labels: [] },
  decision: "allow",
});
const EMPTY_POLICY = policyOf();
const DENY_POLICY = policyOf({ match: { operation: "render" }, decision: "deny" });
const REDACT_POLICY = policyOf({
  match: { operation: "render" },
  decision: "redact",
  redactFields: ["contact"],
});
const CONSENT_POLICY = policyOf({ match: { operation: "render" }, decision: "require_consent" });
const PROOF_POLICY = policyOf({ match: { operation: "render" }, decision: "require_proof" });

test("UT-LLM-02 vault isolation: serialised context holds reference tokens and schema names only", () => {
  const vault = createVault();
  const value = {
    email: VALUE_EMAIL,
    profile: { phone: VALUE_PHONE, note: VALUE_NOTE },
    tags: ["x"],
  };
  const ref = vault.store(value, ["pii"], "contact");
  assert.match(ref, /^ref:[A-Za-z0-9_-]{22}$/);

  const serialised = vault.serialiseContext([ref, { ref, field: "contact_alias" }]);
  const text = JSON.stringify(serialised);
  assert.ok(text.includes(ref), "reference token is present");
  assert.ok(text.includes("contact"), "field name schema is present");
  assert.ok(text.includes("contact_alias"), "declared field name schema is present");
  assert.ok(text.includes("object"), "type schema is present");
  assert.ok(text.includes("email") && text.includes("phone"), "nested field names are schema");

  for (const literal of [VALUE_EMAIL, VALUE_PHONE, VALUE_NOTE]) {
    assert.equal(text.includes(literal), false, `stored literal leaked into context: ${literal}`);
  }

  // The vault object exposes methods only; no stored value is reachable from its surface.
  assert.deepEqual(Object.keys(vault).sort(), [
    "inheritLabel",
    "minimise",
    "redactHistory",
    "render",
    "serialiseContext",
    "store",
    "valueOf",
  ]);
  assert.equal(Object.isFrozen(vault), true);
  assert.equal(JSON.stringify(vault).includes(VALUE_EMAIL), false);

  // Runtime-side lookup returns the value and its label.
  const runtime = vault.valueOf(ref);
  assert.deepEqual(runtime.value, value);
  assert.deepEqual(runtime.label.names, ["pii"]);
  assert.equal(runtime.fieldName, "contact");

  // Opaque tokens differ per store; the label is the join of declared and derived (INV-2).
  const ref2 = vault.store({ nested: { labels: ["derived-x"] } }, ["pii"], "other");
  assert.notEqual(ref2, ref);
  assert.deepEqual(vault.valueOf(ref2).label.names, ["derived-x", "pii"]);

  // Serialising the second value leaks no derived label value either.
  assert.equal(
    JSON.stringify(vault.serialiseContext([ref2])).includes("derived-x-is-not-a-value"),
    false,
  );
  assert.ok(JSON.stringify(vault.serialiseContext([ref2])).includes("nested"));
});

test("store validates declared labels and fieldName; unknown references fail closed", () => {
  const vault = createVault();
  assert.throws(() => vault.store(VALUE_EMAIL, "pii"), TypeError);
  assert.throws(() => vault.store(VALUE_EMAIL, ["pii"], 7), TypeError);
  assert.throws(() => vault.serialiseContext("/not-an-array/"), (error) => {
    return error.code === VAULT_REASON_CODES.INVALID_ENTRY;
  });

  const ref = vault.store("plain text", undefined, "plain");
  assert.deepEqual(vault.valueOf(ref).label.names, []);
  assert.throws(() => vault.valueOf("ref:missing-reference-token"), (error) => {
    return error.code === VAULT_REASON_CODES.UNKNOWN_REFERENCE;
  });
  assert.throws(() => vault.serialiseContext(["ref:missing-reference-token"]), (error) => {
    return error.code === VAULT_REASON_CODES.UNKNOWN_REFERENCE;
  });
});

test("UT-LLM-04 context minimisation: prompt carries a predicate or range, not the value", () => {
  const vault = createVault();
  const ref = vault.store(37, ["pii"], "age");

  const gte = vault.minimise([{ field: "age", ref }], { field: "age", op: "gte", value: 18 });
  assert.equal(gte.length, 1);
  assert.equal(gte[0].field, "age");
  assert.equal(gte[0].op, "gte");
  assert.equal(gte[0].value, 18);
  assert.equal(gte[0].result, true);
  assert.equal(gte[0].ref, ref);
  assert.deepEqual(gte[0].label, ["pii"]);
  assert.equal(JSON.stringify(gte).includes("37"), false, "the stored age is not in the prompt");

  const range = vault.minimise([{ field: "age", ref }], {
    field: "age",
    op: "between",
    range: [18, 65],
  });
  assert.deepEqual(range[0].range, [18, 65]);
  assert.equal(range[0].result, true);
  assert.equal(JSON.stringify(range).includes("37"), false, "the stored age is not in the range");

  const predicate = vault.minimise([{ field: "age", ref }], (stored) => stored >= 18);
  assert.equal(predicate[0].op, "predicate");
  assert.equal(predicate[0].result, true);
  assert.equal(JSON.stringify(predicate).includes("37"), false);

  // A direct value entry is minimised the same way.
  const direct = vault.minimise([{ field: "age", value: 37 }], {
    field: "age",
    op: "lte",
    value: 65,
  });
  assert.equal(direct[0].result, true);
  assert.equal(JSON.stringify(direct).includes("37"), false);

  // A predicate operand that equals the stored value would present the value: refused.
  assert.throws(
    () => vault.minimise([{ field: "age", ref }], { field: "age", op: "eq", value: 37 }),
    (error) => error.code === VAULT_REASON_CODES.INVALID_ENTRY,
  );
  // A spec naming a field that is not present is refused, never silently dropped.
  assert.throws(
    () => vault.minimise([{ field: "age", ref }], { field: "height", op: "gte", value: 180 }),
    (error) => error.code === VAULT_REASON_CODES.INVALID_ENTRY,
  );
  assert.throws(
    () => vault.minimise([{ field: "age", ref }], { field: "age", op: "matches", value: "x" }),
    (error) => error.code === VAULT_REASON_CODES.INVALID_ENTRY,
  );
});

test("render substitutes only after an allow decision from mediate at the sink", () => {
  const vault = createVault();
  const ref = vault.store(VALUE_EMAIL, ["pii"], "email");

  const callerRequest = req();
  const allowed = vault.render(ref, ALLOW_POLICY, callerRequest, undefined);
  assert.equal(allowed.substituted, true);
  assert.equal(allowed.value, VALUE_EMAIL);
  assert.equal(allowed.decision, "allow");
  assert.equal(allowed.mediation.decision, "allow");
  assert.equal(allowed.mediation.reasonCode, REASON_CODES.POLICY_ALLOW);
  assert.deepEqual(allowed.mediation.labelsInvolved, ["pii"]);
  assert.equal(allowed.mediation.intentId, "intent-render");
  // The sink request is never mutated; the value label is joined into the mediation request.
  assert.deepEqual(callerRequest.labels, []);

  const labelledAllow = vault.render(ref, LABELLED_ALLOW_POLICY, req());
  assert.equal(labelledAllow.substituted, true);
  assert.deepEqual(labelledAllow.mediation.labelsInvolved, ["pii"]);
});

test("rendering a reference of a refused value is refused at the sink", () => {
  const vault = createVault();
  const ref = vault.store(VALUE_EMAIL, ["pii"], "email");

  const cases = [
    ["deny", DENY_POLICY, "deny", REASON_CODES.POLICY_DENY],
    ["redact", REDACT_POLICY, "redact", REASON_CODES.POLICY_REDACT],
    ["require_consent", CONSENT_POLICY, "require_consent", REASON_CODES.POLICY_REQUIRE_CONSENT],
    ["require_proof", PROOF_POLICY, "require_proof", REASON_CODES.POLICY_REQUIRE_PROOF],
  ];
  for (const [name, policy, decision, policyReason] of cases) {
    const refused = vault.render(ref, policy, req());
    assert.equal(refused.substituted, false, name);
    assert.equal(refused.ref, ref, name);
    assert.equal(refused.reasonCode, VAULT_REASON_CODES.SINK_REFUSED, name);
    assert.equal(refused.decision, decision, name);
    assert.equal(refused.mediation.decision, decision, name);
    assert.equal(refused.mediation.reasonCode, policyReason, name);
    assert.equal(refused.mediation.intentId, "intent-render", name);
    assert.equal(JSON.stringify(refused).includes(VALUE_EMAIL), false, `${name} leaked the value`);
    assert.equal("value" in refused, false, `${name} carries no value field`);
  }

  // Deny by default: an empty policy refuses even though the request is well formed.
  const emptyRefusal = vault.render(ref, EMPTY_POLICY, req());
  assert.equal(emptyRefusal.substituted, false);
  assert.equal(emptyRefusal.decision, "deny");
  assert.equal(emptyRefusal.mediation.reasonCode, REASON_CODES.DEFAULT_DENY);

  // Conservative label propagation: an allow rule restricted to unlabelled requests does not
  // permit a "pii"-labelled value just because the caller declared no labels.
  const conservative = vault.render(ref, UNLABELLED_ONLY_POLICY, req({ labels: [] }));
  assert.equal(conservative.substituted, false);
  assert.equal(conservative.decision, "deny");
  assert.equal(conservative.mediation.reasonCode, REASON_CODES.DEFAULT_DENY);

  // An unknown reference is refused and never substituted.
  const unknown = vault.render("ref:unknown-token-0000000", ALLOW_POLICY, req());
  assert.equal(unknown.substituted, false);
  assert.equal(unknown.reasonCode, VAULT_REASON_CODES.UNKNOWN_REFERENCE);
  assert.equal(unknown.decision, "deny");
});

test("a labelled literal in history is redacted, not sent", () => {
  const vault = createVault();
  const ref = vault.store(VALUE_EMAIL, ["pii"], "email");
  const iban = "ES9121000418450200051332";
  const history = [
    { role: "user", content: `hello, my email is ${VALUE_EMAIL} please` },
    { role: "assistant", content: [{ type: "text", text: `noted: ${VALUE_EMAIL}` }] },
    "unlabelled plain line",
    { role: "user", content: `iban ${iban} and 37` },
  ];
  const before = JSON.stringify(history);

  const redacted = vault.redactHistory(history, {
    literals: [{ value: iban, labels: ["iban"] }],
  });
  const text = JSON.stringify(redacted);
  assert.equal(text.includes(VALUE_EMAIL), false, "stored labelled literal is redacted");
  assert.equal(text.includes(iban), false, "declared labelled literal is redacted");
  assert.ok(text.includes(ref), "stored literal is replaced by its reference token");
  assert.ok(text.includes(DEFAULT_REDACTION_MARKER), "declared literal uses the redaction marker");
  assert.ok(text.includes("hello, my email is "), "unlabelled text around the literal is kept");
  assert.equal(redacted[2], "unlabelled plain line", "unlabelled entry is untouched");
  assert.equal(JSON.stringify(history), before, "the input history is not mutated");

  // Marker mode and a custom marker; numeric literals match on digit boundaries only.
  const ageRef = vault.store(37, ["pii"], "age");
  assert.match(ageRef, /^ref:/);
  const markerRedacted = vault.redactHistory(
    [{ role: "user", content: "age 37, order 1370" }],
    { mode: "marker", marker: "[X]" },
  );
  assert.equal(markerRedacted[0].content, "age [X], order 1370");

  // A declared literal without a label is not a labelled literal: refused.
  assert.throws(
    () => vault.redactHistory(["text"], { literals: [{ value: "x", labels: [] }] }),
    (error) => error.code === VAULT_REASON_CODES.INVALID_ENTRY,
  );
});

test("model output label is >= the join of the context labels it was given", () => {
  const vault = createVault();
  const ref = vault.store({ email: VALUE_EMAIL }, ["pii"], "contact");
  const contextEntries = [ref, { labels: ["ctx-extra"] }, label(["third"])];

  const outputLabel = vault.inheritLabel(contextEntries, "the user did not say");
  const contextJoin = join(join(vault.valueOf(ref).label, label(["ctx-extra"])), label(["third"]));
  assert.equal(leq(contextJoin, outputLabel), true, "output label is >= the context join");
  assert.deepEqual(outputLabel.names, ["ctx-extra", "pii", "third"]);
  assert.equal(JSON.stringify(outputLabel).includes(VALUE_EMAIL), false);

  // Contributor labels carried by the output itself are joined too (INV-2).
  const tagged = vault.inheritLabel([ref], { labels: ["model-output"] });
  assert.deepEqual(tagged.names, ["model-output", "pii"]);

  // No labelled context and unlabelled output yield the empty label.
  assert.deepEqual(vault.inheritLabel([], "plain").names, []);
  assert.throws(() => vault.inheritLabel(["ref:missing-reference-token"], "x"), (error) => {
    return error.code === VAULT_REASON_CODES.UNKNOWN_REFERENCE;
  });
});

test("VAULT_REASON_CODES is frozen with distinct non-empty refusal reason codes", () => {
  assert.equal(Object.isFrozen(VAULT_REASON_CODES), true);
  const values = Object.values(VAULT_REASON_CODES);
  assert.ok(values.length >= 3);
  for (const value of values) {
    assert.equal(typeof value, "string");
    assert.ok(value.length > 0);
  }
  assert.equal(new Set(values).size, values.length);
  assert.equal(typeof DEFAULT_REDACTION_MARKER, "string");
  assert.ok(DEFAULT_REDACTION_MARKER.length > 0);
});
