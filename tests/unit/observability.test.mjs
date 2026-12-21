// Unit tests for core/observability — redaction-safe observability model (spec S7 / T-016).
// Catalogue: SEC-OBS-01 (SEC-09, plan.md:221) — a protected field's value searched across logs,
// traces, receipts and errors returns zero occurrences; a deliberate value injection into a
// record fails the sanitizer. Contracts: docs/contracts.md row `Observability`
// (`record(event, labels) -> sanitisedRecord`) and INV-13 (output contains label names only).
// Runner: node --test tests/unit/observability.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { DECISIONS } from "../../core/contracts.js";
import { mediate } from "../../core/policy/index.js";
import {
  ALLOWED_FIELDS,
  OBSERVABILITY_REASON_CODES,
  RECORD_KINDS,
  SANITISATION_ERROR_NAME,
  SCALAR_FIELDS,
  SanitisationError,
  record,
  sanitize,
  scan,
} from "../../core/observability/index.js";

// Known protected values that must never appear in any emitted record or error string.
const POSTCODE = "SW1A 1AA";
const DOB = "1985-04-12";
const EMAIL = "alice@example.com";
const PROTECTED = Object.freeze([POSTCODE, DOB, EMAIL]);

// A policy exercising all five decisions (same shape as tests/unit/policy.test.mjs).
const FIVE_DECISION_POLICY = {
  version: 1,
  rules: [
    { match: { operation: "read", action: "quote", purpose: "compare" }, decision: "allow" },
    { match: { operation: "share", labels: ["internal", "public"] }, decision: "redact", redactFields: ["email", "phone"] },
    { match: { operation: "book", action: "book" }, decision: "require_consent" },
    { match: { operation: "sign", action: "attest" }, decision: "require_proof" },
    { match: { operation: "delete" }, decision: "deny" },
  ],
};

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

function fiveMediationResults() {
  return [
    mediate(FIVE_DECISION_POLICY, req(), {}),
    mediate(FIVE_DECISION_POLICY, req({ operation: "share", labels: ["internal", "public"] }), {}),
    mediate(FIVE_DECISION_POLICY, req({ operation: "book", action: "book" }), {}),
    mediate(FIVE_DECISION_POLICY, req({ operation: "sign", action: "attest" }), {}),
    mediate(FIVE_DECISION_POLICY, req({ operation: "delete" }), {}),
  ];
}

function assertSanitisationError(fn, reasonCode) {
  let thrown;
  try {
    fn();
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof SanitisationError, "expected a SanitisationError, got " + String(thrown));
  assert.equal(thrown.name, SANITISATION_ERROR_NAME);
  assert.equal(thrown.reasonCode, reasonCode);
  assert.ok(Object.values(OBSERVABILITY_REASON_CODES).includes(reasonCode), "code must be declared: " + reasonCode);
  // The sanitizer never echoes the offending value into its own error string (SEC-OBS-01).
  assert.equal(scan([thrown.message, String(thrown)], PROTECTED), 0, "error string leaked a protected value");
}

test("SEC-OBS-01 clean: mediation results and ad-hoc log/trace/receipt/error records carry label names only", () => {
  const results = fiveMediationResults();
  const decisions = results.map((result) => result.decision);
  assert.equal(new Set(decisions).size, 5, "all five decisions must be covered: " + decisions.join(","));
  assert.ok(decisions.every((decision) => DECISIONS.includes(decision)));

  const records = [
    ...results.map((result) => record(result, result.labelsInvolved, { kind: "mediation" })),
    record({ kind: "log", labels: ["pii", "internal", "pii"] }),
    record({ kind: "trace", labels: ["pii"], recordedAt: "2026-12-16T10:00:00Z" }),
    record({ kind: "receipt", labels: ["pii"], decision: "allow", reasonCode: "policy-allow", intentId: "intent-1" }),
    record({ kind: "error", labels: ["pii"], reasonCode: "policy-deny" }),
  ];

  // Zero occurrences of every known protected value across the whole emitted set.
  assert.equal(scan(records, PROTECTED), 0);
  const serialised = JSON.stringify(records);
  for (const value of PROTECTED) {
    assert.equal(serialised.includes(value), false, "protected value leaked into records: " + value);
  }

  // Every record is frozen, its labels array is frozen, and every field is allow-listed.
  for (const entry of records) {
    assert.ok(Object.isFrozen(entry), "record must be frozen");
    assert.ok(Object.isFrozen(entry.labels), "labels must be frozen");
    for (const key of Object.keys(entry)) assert.ok(ALLOWED_FIELDS.includes(key), "field not allow-listed: " + key);
    for (const name of entry.labels) assert.equal(typeof name, "string");
  }

  // Label names are present as names, normalised (sorted, unique) through core/labels.
  const redacted = records.find((entry) => entry.kind === "mediation" && entry.decision === "redact");
  assert.deepEqual([...redacted.labels], ["internal", "public"]);
  assert.deepEqual([...records[5].labels], ["internal", "pii"]);
  assert.equal(record({ kind: "log", labels: [] }).labels.length, 0);
  assert.ok(RECORD_KINDS.includes("mediation"));
  assert.ok(Object.isFrozen(RECORD_KINDS));
});

test("SEC-OBS-03 deliberate value injection into a record fails the sanitizer (one case per kind)", () => {
  // 1. a payload field outside the allow-list
  assertSanitisationError(
    () => sanitize({ kind: "log", labels: ["pii"], payload: POSTCODE }),
    OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
  );
  // 2. a nested object or array where a scalar is allowed
  assertSanitisationError(
    () => sanitize({ kind: "log", labels: ["pii"], decision: { nested: "allow" } }),
    OBSERVABILITY_REASON_CODES.NESTED_VALUE,
  );
  assertSanitisationError(
    () => sanitize({ kind: "log", labels: ["pii"], reasonCode: ["policy-allow"] }),
    OBSERVABILITY_REASON_CODES.NESTED_VALUE,
  );
  // 3. a label value put where a label name is expected
  assertSanitisationError(
    () => sanitize({ kind: "trace", labels: ["email=" + EMAIL] }),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
  assertSanitisationError(
    () => sanitize({ kind: "trace", labels: [POSTCODE] }),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
  assertSanitisationError(
    () => sanitize({ kind: "trace", labels: [DOB] }),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
  assertSanitisationError(
    () => sanitize({ kind: "trace", labels: [{ names: ["pii"] }] }),
    OBSERVABILITY_REASON_CODES.NON_STRING_LABEL,
  );
  // 4. a free-text message, on a record and inside an allow-listed scalar
  assertSanitisationError(
    () => sanitize({ kind: "error", labels: ["pii"], message: "customer postcode is " + POSTCODE }),
    OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
  );
  assertSanitisationError(
    () => sanitize({ kind: "error", labels: ["pii"], intentId: "customer says " + EMAIL }),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
  assertSanitisationError(
    () => sanitize({ kind: "error", labels: ["pii"], recordedAt: "yesterday at " + POSTCODE }),
    OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
  );
  // The same strictness holds on the builder path: nothing is truncated or cleaned silently.
  assertSanitisationError(
    () => record({ kind: "log", labels: ["pii"], payload: DOB }),
    OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
  );
  assertSanitisationError(
    () => record({ kind: "error", message: "free text " + EMAIL }),
    OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
  );
  assertSanitisationError(
    () => record({ kind: "trace" }, ["email=" + EMAIL]),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
  assertSanitisationError(() => sanitize("SW1A 1AA"), OBSERVABILITY_REASON_CODES.NOT_AN_OBJECT);
  assertSanitisationError(() => sanitize(null), OBSERVABILITY_REASON_CODES.NOT_AN_OBJECT);
  assertSanitisationError(() => sanitize([]), OBSERVABILITY_REASON_CODES.NOT_AN_OBJECT);
});

test("allow-listed scalars survive; unknown scalars are rejected, never dropped silently", () => {
  const full = sanitize({
    kind: "receipt",
    labels: ["pii", "internal", "pii"],
    decision: "require_consent",
    reasonCode: "policy-require-consent",
    intentId: "intent-9",
    recordedAt: "2026-12-16T10:00:00.000Z",
  });
  assert.deepEqual(full, {
    kind: "receipt",
    labels: ["internal", "pii"],
    decision: "require_consent",
    reasonCode: "policy-require-consent",
    intentId: "intent-9",
    recordedAt: "2026-12-16T10:00:00.000Z",
  });
  assert.deepEqual(Object.keys(full), ["kind", "labels", "decision", "reasonCode", "intentId", "recordedAt"]);
  assert.deepEqual([...SCALAR_FIELDS], ["decision", "reasonCode", "intentId", "recordedAt"]);
  assert.deepEqual([...ALLOWED_FIELDS], ["kind", "labels", "decision", "reasonCode", "intentId", "recordedAt"]);
  assert.ok(Object.isFrozen(ALLOWED_FIELDS) && Object.isFrozen(SCALAR_FIELDS) && Object.isFrozen(OBSERVABILITY_REASON_CODES));

  // Idempotent: sanitising an already-frozen record yields the same record.
  assert.deepEqual(sanitize(full), full);

  // Unknown scalars throw instead of being dropped.
  for (const extra of [{ severity: "info" }, { action: "read" }, { labelValue: "pii" }, { payloadRef: "vault:ref-1" }]) {
    assertSanitisationError(
      () => sanitize({ kind: "log", labels: ["pii"], ...extra }),
      OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
    );
    assertSanitisationError(
      () => record({ kind: "log", labels: ["pii"], ...extra }),
      OBSERVABILITY_REASON_CODES.UNKNOWN_FIELD,
    );
  }
  // A decision outside the five is not an allow-listed scalar value.
  assertSanitisationError(
    () => sanitize({ kind: "log", labels: [], decision: "permit" }),
    OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
  );
  assertSanitisationError(
    () => sanitize({ kind: "log", labels: [], intentId: "" }),
    OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
  );
  assertSanitisationError(
    () => sanitize({ kind: "log", labels: [], recordedAt: "2026-12-16" }),
    OBSERVABILITY_REASON_CODES.INVALID_SCALAR,
  );
  // The kind must be a non-empty string.
  assertSanitisationError(() => sanitize({ labels: [] }), OBSERVABILITY_REASON_CODES.MISSING_KIND);
  assertSanitisationError(() => sanitize({ kind: "", labels: [] }), OBSERVABILITY_REASON_CODES.INVALID_KIND);
  assertSanitisationError(() => sanitize({ kind: 42, labels: [] }), OBSERVABILITY_REASON_CODES.INVALID_KIND);
  assertSanitisationError(
    () => sanitize({ kind: "log with " + POSTCODE, labels: [] }),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
});

test("record() is deterministic and carries only label names plus allow-listed scalars", () => {
  const result = mediate(FIVE_DECISION_POLICY, req({ operation: "share", labels: ["internal", "public"] }), {});
  const first = record(result, result.labelsInvolved, { kind: "mediation" });
  const second = record(result, result.labelsInvolved, { kind: "mediation" });
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.deepEqual(first, {
    kind: "mediation",
    labels: ["internal", "public"],
    decision: "redact",
    reasonCode: "policy-redact",
    intentId: "intent-1",
  });
  // The builder reads label names from the result too, and still rejects a value there.
  assert.deepEqual(record({ kind: "log", labels: ["pii"] }), { kind: "log", labels: ["pii"] });
  assertSanitisationError(
    () => record({ kind: "log", labels: [POSTCODE] }),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
  assertSanitisationError(
    () => record({ kind: "log", labels: ["pii"] }, [DOB]),
    OBSERVABILITY_REASON_CODES.INJECTED_CONTENT,
  );
});

test("scan() returns 0 for clean artifacts and a positive count when a protected value is present", () => {
  const clean = [record({ kind: "log", labels: ["pii"] }), record({ kind: "error", labels: [], reasonCode: "default-deny" })];
  assert.equal(scan(clean, PROTECTED), 0);
  // Positive detection: a deliberately leaked artifact is found.
  assert.equal(scan([{ kind: "log", labels: [], note: "postcode " + POSTCODE }], [POSTCODE]), 1);
  assert.equal(scan(["leak: " + POSTCODE + " and " + POSTCODE], PROTECTED), 2);
  assert.equal(scan([JSON.stringify({ dob: DOB })], [DOB]), 1);
  assert.equal(scan([], PROTECTED), 0);
  // Artifacts may be a single record rather than a list.
  assert.equal(scan({ kind: "trace", labels: [], leaked: EMAIL }, [EMAIL]), 1);
});
