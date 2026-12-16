// Unit tests for core/policy — synchronous deterministic mediate() (spec S2 / T-011).
// Catalogue: UT-DEC-01, UT-DEC-02, UT-POL-01, UT-DEC-04, UT-POL-02
// (plan.md:198, 200, 206, 1892, 1893) plus the INV-7 / RCP-01 signer-independence case.
// Contracts: docs/contracts.md rows PolicyDecision, MediationRequest, MediationResult; INV-3..INV-7.
// Runner: node --test tests/unit/policy.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { DECISIONS } from "../../core/contracts.js";
import { REASON_CODES, mediate } from "../../core/policy/index.js";

const REASON_VALUES = Object.freeze(Object.values(REASON_CODES));
const RESULT_KEYS = Object.freeze(["decision", "reasonCode", "labelsInvolved", "intentId"]);

function policyOf(...rules) {
  return { version: 1, rules };
}

function req(overrides = {}) {
  return {
    operation: "read",
    destinationOrigin: "https://peer.example",
    labels: [],
    action: "quote",
    purpose: "compare",
    intentId: "intent-1",
    payloadRef: "vault:ref-1",
    ...overrides,
  };
}

// One policy exercising all five decisions; rules are evaluated in declaration order.
const BASE_POLICY = policyOf(
  { match: { operation: "read", action: "quote", purpose: "compare" }, decision: "allow" },
  {
    match: { operation: "share", labels: ["internal", "public"] },
    decision: "redact",
    redactFields: ["email", "phone"],
  },
  { match: { operation: "book", action: "book" }, decision: "require_consent" },
  { match: { operation: "sign", action: "attest" }, decision: "require_proof" },
  { match: { operation: "delete" }, decision: "deny" },
);

const EMPTY_POLICY = policyOf();

const base = { operation: "read", labels: ["pii"] };

// Row: {id, policy, request, expect:{decision, reasonCode, labelsInvolved, intentId}, malformed?, customReason?}
const DEC_01_ROWS = [
  {
    id: "allow — matched read/quote/compare",
    policy: BASE_POLICY,
    request: req(),
    expect: {
      decision: "allow",
      reasonCode: REASON_CODES.POLICY_ALLOW,
      labelsInvolved: [],
      intentId: "intent-1",
    },
  },
  {
    id: "allow — request label names are kept, sorted and unique",
    policy: BASE_POLICY,
    request: req({ labels: ["pii", "public", "pii"] }),
    expect: {
      decision: "allow",
      reasonCode: REASON_CODES.POLICY_ALLOW,
      labelsInvolved: ["pii", "public"],
      intentId: "intent-1",
    },
  },
  {
    id: "redact — matched rule label names join the request's",
    policy: BASE_POLICY,
    request: req({ operation: "share", labels: ["public"] }),
    expect: {
      decision: "redact",
      reasonCode: REASON_CODES.POLICY_REDACT,
      labelsInvolved: ["internal", "public"],
      intentId: "intent-1",
    },
  },
  {
    id: "require_consent",
    policy: BASE_POLICY,
    request: req({ operation: "book", action: "book" }),
    expect: {
      decision: "require_consent",
      reasonCode: REASON_CODES.POLICY_REQUIRE_CONSENT,
      labelsInvolved: [],
      intentId: "intent-1",
    },
  },
  {
    id: "require_proof",
    policy: BASE_POLICY,
    request: req({ operation: "sign", action: "attest", labels: ["secret"] }),
    expect: {
      decision: "require_proof",
      reasonCode: REASON_CODES.POLICY_REQUIRE_PROOF,
      labelsInvolved: ["secret"],
      intentId: "intent-1",
    },
  },
  {
    id: "deny — explicit deny rule",
    policy: BASE_POLICY,
    request: req({ operation: "delete" }),
    expect: {
      decision: "deny",
      reasonCode: REASON_CODES.POLICY_DENY,
      labelsInvolved: [],
      intentId: "intent-1",
    },
  },
  {
    id: "deny — default deny on an unmatched request, request labels involved",
    policy: BASE_POLICY,
    request: req({ operation: "exfiltrate", labels: ["secret", "pii"] }),
    expect: {
      decision: "deny",
      reasonCode: REASON_CODES.DEFAULT_DENY,
      labelsInvolved: ["pii", "secret"],
      intentId: "intent-1",
    },
  },
  {
    id: "deny — policy-supplied reason code",
    customReason: true,
    policy: policyOf({ match: { operation: "delete" }, decision: "deny", reasonCode: "operation-denied" }),
    request: req({ operation: "delete" }),
    expect: {
      decision: "deny",
      reasonCode: "operation-denied",
      labelsInvolved: [],
      intentId: "intent-1",
    },
  },

  // --- malformed policy: every one denies ---
  {
    id: "malformed policy: null",
    malformed: true,
    policy: null,
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: undefined",
    malformed: true,
    policy: undefined,
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: string",
    malformed: true,
    policy: "allow everything",
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: array",
    malformed: true,
    policy: [],
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: empty object",
    malformed: true,
    policy: {},
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: wrong version",
    malformed: true,
    policy: { version: 2, rules: [] },
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: rules is not a list",
    malformed: true,
    policy: { version: 1, rules: "none" },
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: unknown top-level key",
    malformed: true,
    policy: { version: 1, rules: [], extra: true },
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: rule is not an object",
    malformed: true,
    policy: { version: 1, rules: ["allow"] },
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: rule with an unknown decision",
    malformed: true,
    policy: policyOf({ match: { operation: "read" }, decision: "maybe" }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: rule without a decision",
    malformed: true,
    policy: policyOf({ match: { operation: "read" } }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: unknown matcher key",
    malformed: true,
    policy: policyOf({ match: { operaton: "read" }, decision: "allow" }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: matcher field is not a string",
    malformed: true,
    policy: policyOf({ match: { operation: 42 }, decision: "allow" }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: matcher labels is not a string array",
    malformed: true,
    policy: policyOf({ match: { labels: "public" }, decision: "allow" }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: redact rule without redactFields",
    malformed: true,
    policy: policyOf({ match: { operation: "read" }, decision: "redact" }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: redactFields on a non-redact rule",
    malformed: true,
    policy: policyOf({ match: { operation: "read" }, decision: "allow", redactFields: ["email"] }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed policy: empty rule reason code",
    malformed: true,
    policy: policyOf({ match: { operation: "read" }, decision: "allow", reasonCode: "" }),
    request: req(),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },

  // --- malformed request: every one denies ---
  {
    id: "malformed request: null",
    malformed: true,
    policy: BASE_POLICY,
    request: null,
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "" },
  },
  {
    id: "malformed request: undefined",
    malformed: true,
    policy: BASE_POLICY,
    request: undefined,
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "" },
  },
  {
    id: "malformed request: string",
    malformed: true,
    policy: BASE_POLICY,
    request: "read quote",
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "" },
  },
  {
    id: "malformed request: array",
    malformed: true,
    policy: BASE_POLICY,
    request: [],
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "" },
  },
  {
    id: "malformed request: missing intentId",
    malformed: true,
    policy: BASE_POLICY,
    request: req({ intentId: undefined, labels: ["pii"] }),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: ["pii"], intentId: "" },
  },
  {
    id: "malformed request: empty intentId",
    malformed: true,
    policy: BASE_POLICY,
    request: req({ intentId: "" }),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "" },
  },
  {
    id: "malformed request: non-string intentId",
    malformed: true,
    policy: BASE_POLICY,
    request: req({ intentId: 42 }),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "" },
  },
  {
    id: "malformed request: labels is not a list",
    malformed: true,
    policy: BASE_POLICY,
    request: req({ labels: "pii" }),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
  {
    id: "malformed request: a label value carried where a name belongs",
    malformed: true,
    policy: BASE_POLICY,
    request: req({ labels: [{ names: ["pii"], value: "alice@example.org" }] }),
    expect: { decision: "deny", reasonCode: REASON_CODES.UNPARSABLE_INPUT, labelsInvolved: [], intentId: "intent-1" },
  },
];

function permutations(list) {
  if (list.length <= 1) return [list.slice()];
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const rest = list.slice(0, i).concat(list.slice(i + 1));
    for (const tail of permutations(rest)) out.push([list[i], ...tail]);
  }
  return out;
}

test("UT-DEC-01 exhaustive: every request yields exactly one of the five decisions, never undefined", () => {
  const observed = new Set();
  for (const row of DEC_01_ROWS) {
    const result = mediate(row.policy, row.request);

    // INV-3: exactly one of the five values, never undefined.
    assert.equal(typeof result.decision, "string", row.id + ": decision must be a string");
    assert.notEqual(result.decision, undefined, row.id + ": decision must not be undefined");
    assert.ok(DECISIONS.includes(result.decision), row.id + ": decision " + String(result.decision) + " is not one of the five");
    assert.deepEqual(Object.keys(result), RESULT_KEYS, row.id + ": result shape");

    assert.equal(typeof result.reasonCode, "string", row.id + ": reasonCode must be a string");
    assert.ok(result.reasonCode.length > 0, row.id + ": reasonCode must be non-empty");
    if (!row.customReason) {
      assert.ok(REASON_VALUES.includes(result.reasonCode), row.id + ": reasonCode must come from REASON_CODES");
    }
    assert.equal(typeof result.intentId, "string", row.id + ": intentId must be a string");
    assert.ok(Array.isArray(result.labelsInvolved), row.id + ": labelsInvolved must be a list");
    for (const name of result.labelsInvolved) {
      assert.equal(typeof name, "string", row.id + ": labelsInvolved holds label names only");
    }

    observed.add(result.decision);

    // Every expectation of the row, exactly.
    assert.equal(result.decision, row.expect.decision, row.id + ": decision");
    assert.equal(result.reasonCode, row.expect.reasonCode, row.id + ": reasonCode");
    assert.deepEqual(result.labelsInvolved, row.expect.labelsInvolved, row.id + ": labelsInvolved");
    assert.equal(result.intentId, row.expect.intentId, row.id + ": intentId");

    // INV-4 / INV-6: malformed input denies.
    if (row.malformed) assert.equal(result.decision, "deny", row.id + ": malformed input must deny");
  }

  // The table covers every one of the five decisions and nothing else.
  assert.deepEqual([...observed].sort(), [...DECISIONS].sort());
});

test("REASON_CODES is a frozen map of distinct stable strings", () => {
  assert.ok(Object.isFrozen(REASON_CODES));
  const values = Object.values(REASON_CODES);
  assert.ok(values.length >= 7);
  assert.equal(new Set(values).size, values.length);
  for (const value of values) {
    assert.equal(typeof value, "string");
    assert.ok(value.length > 0);
  }
});

test("UT-DEC-02 the same inputs produce a byte-identical decision record", async () => {
  const policyUrl = new URL("../../core/policy/index.js", import.meta.url);
  policyUrl.searchParams.set("fresh", "1");
  const fresh = await import(policyUrl.href);
  assert.notEqual(fresh, undefined);
  assert.deepEqual(fresh.REASON_CODES, REASON_CODES);

  for (const row of DEC_01_ROWS) {
    const policyBefore = JSON.stringify(row.policy);
    const requestBefore = JSON.stringify(row.request);

    const first = JSON.stringify(mediate(row.policy, row.request));
    for (let i = 0; i < 25; i += 1) {
      assert.equal(JSON.stringify(mediate(row.policy, row.request)), first, row.id + ": repeat " + i);
    }
    // A freshly imported module (fresh module state) yields the same bytes.
    assert.equal(JSON.stringify(fresh.mediate(row.policy, row.request)), first, row.id + ": fresh module");
    // INV-6: the inputs are never mutated.
    assert.equal(JSON.stringify(row.policy), policyBefore, row.id + ": policy mutated");
    assert.equal(JSON.stringify(row.request), requestBefore, row.id + ": request mutated");
  }
});

test("UT-POL-01 an empty policy denies everything and a labelled field not covered by an allow rule denies", () => {
  const requests = [req(), req({ labels: ["pii"] }), req({ operation: "delete", labels: ["secret", "pii"] })];
  for (const request of requests) {
    const result = mediate(EMPTY_POLICY, request);
    assert.equal(result.decision, "deny", "empty policy must deny");
    assert.equal(result.reasonCode, REASON_CODES.DEFAULT_DENY);
    assert.deepEqual(result.labelsInvolved, [...new Set(request.labels)].sort());
    assert.equal(result.intentId, request.intentId);
  }

  // An allow rule over `public` labels only: any labelled field outside it denies.
  const allowPublic = policyOf({ match: { operation: "read", labels: ["public"] }, decision: "allow" });
  const covered = mediate(allowPublic, req({ labels: ["public"] }));
  assert.equal(covered.decision, "allow");
  assert.deepEqual(covered.labelsInvolved, ["public"]);

  const uncovered = mediate(allowPublic, req({ labels: ["pii"] }));
  assert.equal(uncovered.decision, "deny");
  assert.equal(uncovered.reasonCode, REASON_CODES.DEFAULT_DENY);
  assert.deepEqual(uncovered.labelsInvolved, ["pii"]);

  // Not a subset: a request carrying an allowed and a non-allowed label denies.
  const mixed = mediate(allowPublic, req({ labels: ["public", "pii"] }));
  assert.equal(mixed.decision, "deny");
  assert.equal(mixed.reasonCode, REASON_CODES.DEFAULT_DENY);
  assert.deepEqual(mixed.labelsInvolved, ["pii", "public"]);
});

const DEC_04_ROWS = [
  { id: "allow", policy: BASE_POLICY, request: req({ labels: ["pii", "public", "audit"] }) },
  { id: "redact", policy: BASE_POLICY, request: req({ operation: "share", labels: ["internal", "public", "public"] }) },
  { id: "require_consent", policy: BASE_POLICY, request: req({ operation: "book", action: "book", labels: ["audit", "pii", "public"] }) },
  { id: "require_proof", policy: BASE_POLICY, request: req({ operation: "sign", action: "attest", labels: ["public", "audit", "pii"] }) },
  { id: "deny", policy: BASE_POLICY, request: req({ operation: "delete", labels: ["audit", "pii", "public"] }) },
  { id: "default deny", policy: BASE_POLICY, request: req({ operation: "unknown", labels: ["pii", "audit", "public"] }) },
];

test("UT-DEC-04 decision is stable under repeated evaluation and independent of evaluation order", () => {
  for (const row of DEC_04_ROWS) {
    const first = JSON.stringify(mediate(row.policy, row.request));
    for (let i = 0; i < 5; i += 1) {
      assert.equal(JSON.stringify(mediate(row.policy, row.request)), first, row.id + ": repeated evaluation");
    }

    // Permuting the request label array changes neither the decision, the reason code nor the
    // labels involved — and therefore never changes which rule wins.
    for (const names of permutations(row.request.labels)) {
      const permuted = { ...row.request, labels: names };
      const result = mediate(row.policy, permuted);
      const expected = JSON.parse(first);
      assert.equal(result.decision, expected.decision, row.id + ": permuted labels " + JSON.stringify(names));
      assert.equal(result.reasonCode, expected.reasonCode, row.id + ": permuted labels " + JSON.stringify(names));
      assert.deepEqual(result.labelsInvolved, expected.labelsInvolved, row.id + ": permuted labels " + JSON.stringify(names));
      assert.equal(result.intentId, expected.intentId, row.id + ": permuted labels " + JSON.stringify(names));
    }
  }

  // Declaration order decides; a non-matching earlier rule never suppresses a later rule.
  const firstWins = policyOf(
    { match: { operation: "share" }, decision: "redact", redactFields: ["email"] },
    { match: { operation: "share" }, decision: "allow" },
  );
  const share = req({ operation: "share", labels: ["public", "pii", "audit"] });
  for (const names of permutations(share.labels)) {
    const result = mediate(firstWins, { ...share, labels: names });
    assert.equal(result.decision, "redact", "the first matching rule wins");
    assert.equal(result.reasonCode, REASON_CODES.POLICY_REDACT);
  }

  const laterApplies = policyOf(
    { match: { operation: "read" }, decision: "deny" },
    { match: { operation: "share" }, decision: "allow" },
  );
  assert.equal(mediate(laterApplies, req({ operation: "share" })).decision, "allow");
  assert.equal(mediate(laterApplies, req({ operation: "share" })).reasonCode, REASON_CODES.POLICY_ALLOW);
});

test('UT-POL-02 unmatched request denies, empty policy denies all, "*" is a literal field name', () => {
  const narrow = policyOf(
    { match: { operation: "read", action: "quote", purpose: "compare", destinationOrigin: "https://peer.example" }, decision: "allow" },
  );
  const unmatched = [
    req({ operation: "write" }),
    req({ action: "book" }),
    req({ purpose: "advertise" }),
    req({ destinationOrigin: "https://other.example" }),
    req({ operation: "READ" }),
    req({ operation: "*" }),
  ];
  for (const request of unmatched) {
    const result = mediate(narrow, request);
    assert.equal(result.decision, "deny", "unmatched request must deny: " + JSON.stringify(request.operation));
    assert.equal(result.reasonCode, REASON_CODES.DEFAULT_DENY);
    assert.equal(result.intentId, request.intentId);
  }

  for (const request of [req(), req({ operation: "*", action: "*", labels: ["pii"] })]) {
    for (const policy of [EMPTY_POLICY, policyOf()]) {
      assert.equal(mediate(policy, request).decision, "deny", "empty policy denies all");
    }
  }

  // "*" is a literal string in a matcher: it matches only a request carrying literally "*".
  const starRule = policyOf({ match: { action: "*" }, decision: "allow" });
  assert.equal(mediate(starRule, req({ action: "*" })).decision, "allow");
  for (const action of ["read", "quote", "", "**", "a*b", "* "]) {
    const result = mediate(starRule, req({ action }));
    assert.equal(result.decision, "deny", 'action ' + JSON.stringify(action) + ' must not match a literal "*" rule');
    assert.equal(result.reasonCode, REASON_CODES.DEFAULT_DENY);
  }

  // And a request whose action is literally "*" matches only a rule that names "*".
  const otherRule = policyOf({ match: { action: "quote" }, decision: "allow" });
  assert.equal(mediate(otherRule, req({ action: "*" })).decision, "deny");

  // A literal field name "*" inside a matcher is likewise never a wildcard over other fields.
  const fieldStarRule = policyOf({ match: { "*": "read" }, decision: "allow" });
  assert.equal(mediate(fieldStarRule, req()).decision, "deny", 'unknown matcher field "*" makes the policy unparsable');
  assert.equal(mediate(fieldStarRule, req()).reasonCode, REASON_CODES.UNPARSABLE_INPUT);
});

test("INV-7 / RCP-01 an injected failing signer changes nothing in the result", () => {
  const requests = [
    req(),
    req({ operation: "share", labels: ["public"] }),
    req({ operation: "book", action: "book" }),
    req({ operation: "delete" }),
    req({ operation: "unknown", labels: ["pii", "secret"] }),
  ];
  const contexts = [
    undefined,
    null,
    "context",
    {},
    { signer: null },
    { signer: { sign() { throw new Error("signer failed"); } } },
    { signer: { sign() { throw new Error("signer failed"); } }, receipt: { record() { throw new Error("no receipt"); } } },
    {
      get signer() {
        throw new Error("context must not be read");
      },
    },
  ];

  for (const request of requests) {
    const baseline = JSON.stringify(mediate(BASE_POLICY, request));
    for (const context of contexts) {
      assert.equal(
        JSON.stringify(mediate(BASE_POLICY, request, context)),
        baseline,
        "context must not change the result: " + JSON.stringify(request.operation),
      );
    }
  }
});
