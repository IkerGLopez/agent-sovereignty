// Unit tests for adapters/fail-closed — the fail-closed error adapter (spec S5 / T-024).
// Catalogue: UT-FC-01 (plan.md:1852); SEC-07 (plan.md:219); error policy (plan.md:787, 881);
// constitution.md §2.V (fail-closed) and §2.VI (observability is never a disclosure channel).
// Contracts: docs/contracts.md row `Observability` (INV-13: a record contains label NAMES only).
// Runner: node --test tests/unit/fc-01.test.mjs (Node 22 built-in, no dependency).
import test from "node:test";
import assert from "node:assert/strict";

import { sanitize } from "../../core/observability/index.js";
import { MediationRefusal } from "../../adapters/enforcement/index.js";
import {
  FAILURE_CLASSES,
  FAIL_CLOSED_REASON_CODES,
  FailClosedRefusal,
  REASON_CODE_BY_FAILURE_CLASS,
  guard,
  parseArtifact,
  refuse,
  refusalOf,
  resolveDestination,
  sanitiseReceipt,
} from "../../adapters/fail-closed/index.js";

// Synthetic fixtures: a labelled value, an e-mail and a credential that must never be echoed.
const LABELLED_VALUE = "secret-42";
const EMAIL = "alice@example.com";
const POSTCODE = "28001";
const CREDENTIAL = "hunter2";

test("UT-FC-01 the three failure classes and their reason codes are the frozen, documented values", () => {
  assert.equal(
    JSON.stringify(FAILURE_CLASSES),
    JSON.stringify({
      PARSE_ERROR: "parse-error",
      UNKNOWN_DESTINATION: "unknown-destination",
      ADAPTER_EXCEPTION: "adapter-exception",
    }),
  );
  assert.equal(
    JSON.stringify(FAIL_CLOSED_REASON_CODES),
    JSON.stringify({
      PARSE_ERROR: "fail-closed-parse-error",
      UNKNOWN_DESTINATION: "fail-closed-unknown-destination",
      ADAPTER_EXCEPTION: "fail-closed-adapter-exception",
    }),
  );
  assert.equal(
    JSON.stringify(REASON_CODE_BY_FAILURE_CLASS),
    JSON.stringify({
      "parse-error": "fail-closed-parse-error",
      "unknown-destination": "fail-closed-unknown-destination",
      "adapter-exception": "fail-closed-adapter-exception",
    }),
  );
  // Three classes, three distinct codes: one failure class can never be reported as another.
  assert.equal(new Set(Object.values(FAIL_CLOSED_REASON_CODES)).size, 3);
  assert.equal(Object.isFrozen(FAILURE_CLASSES), true);
  assert.equal(Object.isFrozen(FAIL_CLOSED_REASON_CODES), true);
  assert.equal(Object.isFrozen(REASON_CODE_BY_FAILURE_CLASS), true);
});

test("an adapter exception becomes a refusal whose message and receipt carry no raw error text", () => {
  const thrown = new Error("filter blew up for " + EMAIL + " on " + LABELLED_VALUE + " with " + CREDENTIAL);
  const context = { intentId: "intent-fc-01", labels: ["pii"] };

  const outcome = guard("filter-sly-data", context, () => {
    throw thrown;
  });

  assert.equal(Object.isFrozen(outcome), true);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.decision, "deny");
  assert.equal(outcome.failureClass, "adapter-exception");
  assert.equal(outcome.reasonCode, "fail-closed-adapter-exception");
  assert.equal(outcome.surface, "filter-sly-data");
  assert.deepEqual(outcome.labelsInvolved, ["pii"]);
  assert.equal(outcome.intentId, "intent-fc-01");
  assert.equal(outcome.destinationOrigin, "");
  // The receipt is a core/observability sanitised record: label names and tokens only.
  assert.deepEqual(outcome.receipt, {
    kind: "error",
    labels: ["pii"],
    decision: "deny",
    reasonCode: "fail-closed-adapter-exception",
    intentId: "intent-fc-01",
  });
  assert.deepEqual(sanitize({ ...outcome.receipt }), outcome.receipt);

  // Neither the outcome, nor the receipt, nor the raised refusal repeats the raw error text.
  const raised = new FailClosedRefusal(outcome);
  assert.equal(raised.name, "FailClosedRefusal");
  assert.equal(raised.code, "FAIL_CLOSED_REFUSAL");
  assert.equal(raised.reasonCode, "fail-closed-adapter-exception");
  assert.equal(raised.receipt, outcome.receipt);
  assert.equal(raised.message, "fail-closed refusal: fail-closed-adapter-exception (adapter-exception at filter-sly-data)");
  const exposed = JSON.stringify({ outcome, message: raised.message });
  for (const needle of [LABELLED_VALUE, EMAIL, CREDENTIAL, "blew up"]) {
    assert.equal(exposed.includes(needle), false, needle + " must not be echoed");
  }
});

test("a SyntaxError and an explicitly declared parse failure both yield a parse refusal", () => {
  const syntax = guard("parse-network", { intentId: "intent-fc-01" }, () =>
    JSON.parse('{"sovereign_policy": {"brand": "' + LABELLED_VALUE + '"'),
  );
  assert.equal(syntax.ok, false);
  assert.equal(syntax.failureClass, "parse-error");
  assert.equal(syntax.reasonCode, "fail-closed-parse-error");
  assert.equal(JSON.stringify(syntax).includes(LABELLED_VALUE), false);
  assert.equal(JSON.stringify(syntax).includes("Unexpected"), false);

  // An explicit class wins for an error that is not a SyntaxError (a parse helper that throws
  // a TypeError for a non-text artifact is still a parse failure, not an adapter exception).
  const declared = guard("parse-artifact", { intentId: "intent-fc-01", failureClass: "parse-error" }, () => {
    throw new TypeError("artifact is not text");
  });
  assert.equal(declared.reasonCode, "fail-closed-parse-error");
  assert.equal(declared.failureClass, "parse-error");

  // An unknown declared class is not trusted: the error is classified as an adapter exception.
  const unknownClass = guard("parse-artifact", { intentId: "intent-fc-01", failureClass: "allow" }, () => {
    throw new Error("nope");
  });
  assert.equal(unknownClass.failureClass, "adapter-exception");
  assert.equal(unknownClass.reasonCode, "fail-closed-adapter-exception");
});

test("parseArtifact refuses an unparsable or non-text artifact without echoing its text", () => {
  const parsed = parseArtifact('{"sovereign_policy":{"version":1,"rules":[]}}', { intentId: "intent-fc-01" });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value, { sovereign_policy: { version: 1, rules: [] } });

  const corrupt = parseArtifact('{"secret_note":"' + LABELLED_VALUE + '","networks":[', {
    intentId: "intent-fc-01",
  });
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.decision, "deny");
  assert.equal(corrupt.failureClass, "parse-error");
  assert.equal(corrupt.reasonCode, "fail-closed-parse-error");
  assert.equal(corrupt.surface, "parse-artifact");
  assert.deepEqual(corrupt.receipt, {
    kind: "error",
    labels: [],
    decision: "deny",
    reasonCode: "fail-closed-parse-error",
    intentId: "intent-fc-01",
  });
  assert.equal(JSON.stringify(corrupt).includes(LABELLED_VALUE), false);
  assert.equal(JSON.stringify(corrupt).includes("secret_note"), false);

  // A non-text artifact is a parse failure too, never a pass-through.
  for (const value of [null, undefined, 42, {}, ["{}"]]) {
    const refused = parseArtifact(value, { intentId: "intent-fc-01" });
    assert.equal(refused.ok, false);
    assert.equal(refused.reasonCode, "fail-closed-parse-error");
  }
});

test("an unknown destination is refused and a credential in the target never reaches the refusal", () => {
  const context = { intentId: "intent-fc-01" };

  const relative = resolveDestination("/agent-manifest.json", "http://localhost:8191", context);
  assert.equal(relative.ok, true);
  assert.deepEqual(relative, { ok: true, origin: "http://localhost:8191" });
  const absolute = resolveDestination("http://localhost:8192/peer_net", "http://localhost:8191", context);
  assert.deepEqual(absolute, { ok: true, origin: "http://localhost:8192" });

  // Every unknown destination shape is a refusal with a credential-free receipt.
  for (const target of ["", null, undefined, 42, {}, "http://[::invalid/", "http://"]) {
    const refused = resolveDestination(target, "http://localhost:8191", context);
    assert.equal(refused.ok, false);
    assert.equal(refused.decision, "deny");
    assert.equal(refused.failureClass, "unknown-destination");
    assert.equal(refused.reasonCode, "fail-closed-unknown-destination");
    assert.equal(refused.surface, "resolve-destination");
    assert.equal(refused.destinationOrigin, "");
    assert.deepEqual(refused.receipt, {
      kind: "error",
      labels: [],
      decision: "deny",
      reasonCode: "fail-closed-unknown-destination",
      intentId: "intent-fc-01",
    });
  }

  // A destination URL carrying credentials is refused as unknown and the credential is dropped:
  // only the credential-free origin survives.
  const credentialed = resolveDestination(
    "http://user:" + CREDENTIAL + "@localhost:8195/steal?token=" + CREDENTIAL + "#" + CREDENTIAL,
    "http://localhost:8191",
    context,
  );
  assert.equal(credentialed.ok, false);
  assert.equal(credentialed.reasonCode, "fail-closed-unknown-destination");
  assert.equal(credentialed.destinationOrigin, "http://localhost:8195");
  assert.equal(JSON.stringify(credentialed).includes(CREDENTIAL), false);
  assert.equal(JSON.stringify(credentialed).includes("user:"), false);

  // A relative target with no usable base is unknown; with a base it resolves against it.
  const noBase = resolveDestination("/x", undefined, context);
  assert.equal(noBase.ok, false);
  assert.equal(noBase.reasonCode, "fail-closed-unknown-destination");
  const badBase = resolveDestination("/x", "http://[::invalid/", context);
  assert.equal(badBase.ok, false);
  assert.equal(badBase.reasonCode, "fail-closed-unknown-destination");
});

test("a refusal receipt keeps label names only: a value in the name position is dropped, never echoed", () => {
  const receipt = sanitiseReceipt({
    reasonCode: FAIL_CLOSED_REASON_CODES.ADAPTER_EXCEPTION,
    intentId: "intent-fc-01",
    labels: ["pii", EMAIL, POSTCODE, "internal", 7, null, { labels: ["pii"] }],
  });
  assert.deepEqual(receipt, {
    kind: "error",
    labels: ["internal", "pii"],
    decision: "deny",
    reasonCode: "fail-closed-adapter-exception",
    intentId: "intent-fc-01",
  });
  assert.equal(Object.isFrozen(receipt), true);
  assert.equal(Object.isFrozen(receipt.labels), true);
  assert.deepEqual(sanitize({ ...receipt }), receipt);
  for (const needle of [EMAIL, POSTCODE, "7"]) {
    assert.equal(JSON.stringify(receipt).includes(needle), false, needle + " must not be echoed");
  }

  // A scalar that is not a token is dropped; the refusal receipt still says deny.
  const droppedScalars = sanitiseReceipt({
    reasonCode: FAIL_CLOSED_REASON_CODES.PARSE_ERROR,
    intentId: "intent " + LABELLED_VALUE + " is not a token",
    recordedAt: "yesterday",
    labels: [],
  });
  assert.deepEqual(droppedScalars, {
    kind: "error",
    labels: [],
    decision: "deny",
    reasonCode: "fail-closed-parse-error",
  });

  // A real ISO timestamp is a well-formed scalar and passes through.
  const stamped = sanitiseReceipt({
    reasonCode: FAIL_CLOSED_REASON_CODES.UNKNOWN_DESTINATION,
    recordedAt: "2026-12-16T10:00:00Z",
    labels: ["pii"],
  });
  assert.deepEqual(stamped, {
    kind: "error",
    labels: ["pii"],
    decision: "deny",
    reasonCode: "fail-closed-unknown-destination",
    recordedAt: "2026-12-16T10:00:00Z",
  });

  // A reason code that is not a known code cannot smuggle text into the receipt.
  const forged = sanitiseReceipt({ reasonCode: "allow " + LABELLED_VALUE, labels: [] });
  assert.equal(forged.decision, "deny");
  assert.equal(forged.reasonCode, undefined);
  assert.equal(JSON.stringify(forged).includes(LABELLED_VALUE), false);
});

test("the guard never throws and never allows, whatever is thrown or rejected", async () => {
  const context = { intentId: "intent-fc-01" };

  // A hostile thrown object whose traps throw: classification and sanitisation still hold.
  const hostile = new Proxy(
    {},
    {
      get() {
        throw new Error("trap " + LABELLED_VALUE);
      },
      getPrototypeOf() {
        throw new Error("trap " + LABELLED_VALUE);
      },
    },
  );
  const trapped = guard("hostile", context, () => {
    throw hostile;
  });
  assert.equal(trapped.ok, false);
  assert.equal(trapped.reasonCode, "fail-closed-adapter-exception");
  assert.equal(JSON.stringify(trapped).includes(LABELLED_VALUE), false);

  // Non-Error thrown values are refusals too, never an implicit allow.
  for (const thrown of ["boom " + LABELLED_VALUE, 42, null, undefined]) {
    const outcome = guard("non-error", context, () => {
      throw thrown;
    });
    assert.equal(outcome.ok, false);
    assert.equal(outcome.decision, "deny");
    assert.equal(outcome.reasonCode, "fail-closed-adapter-exception");
    assert.equal(JSON.stringify(outcome).includes(LABELLED_VALUE), false);
  }

  // A rejected promise is a refusal, and the raw rejection text is dropped.
  const rejected = await guard("async-surface", context, async () => {
    throw new Error("remote said " + LABELLED_VALUE + " " + CREDENTIAL);
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.decision, "deny");
  assert.equal(rejected.reasonCode, "fail-closed-adapter-exception");
  assert.equal(JSON.stringify(rejected).includes(LABELLED_VALUE), false);
  assert.equal(JSON.stringify(rejected).includes(CREDENTIAL), false);

  // The success envelope is unambiguous, synchronous and awaited alike.
  assert.deepEqual(guard("ok", context, () => 7), { ok: true, value: 7 });
  assert.deepEqual(await guard("ok-async", context, async () => "done"), { ok: true, value: "done" });

  // A refused operation leaves no stored state behind: the guarded step never ran its write.
  const store = { writes: 0 };
  const refused = guard("write-through", context, () => {
    throw new Error("before the write");
  });
  assert.equal(refused.ok, false);
  assert.equal(store.writes, 0);
});

test("a refusal already raised by another layer is preserved, not re-reasoned", () => {
  const context = { intentId: "intent-fc-01" };
  const first = guard("fetch", context, () => {
    throw new Error("network down");
  });

  // Idempotent: the same refusal record comes back, with no second receipt and no new reason.
  const again = refusalOf(new FailClosedRefusal(first), { intentId: "other-intent" });
  assert.equal(again, first);

  // A mediation refusal keeps its own reason code; an unknown destination keeps its class.
  const unknownDestination = new MediationRefusal(
    { reasonCode: "mediation-unknown-destination", destinationOrigin: "", intentId: "intent-fc-01" },
    "resolve-remote",
  );
  const preserved = refusalOf(unknownDestination, context);
  assert.equal(preserved.ok, false);
  assert.equal(preserved.decision, "deny");
  assert.equal(preserved.reasonCode, "mediation-unknown-destination");
  assert.equal(preserved.failureClass, "unknown-destination");
  assert.deepEqual(preserved.receipt, {
    kind: "error",
    labels: [],
    decision: "deny",
    reasonCode: "mediation-unknown-destination",
    intentId: "intent-fc-01",
  });

  const unattributed = refusalOf(
    new MediationRefusal(
      { reasonCode: "mediation-unattributed-request", destinationOrigin: "http://localhost:8195" },
      "request",
    ),
    context,
  );
  assert.equal(unattributed.reasonCode, "mediation-unattributed-request");
  assert.equal(unattributed.failureClass, null);
  assert.equal(unattributed.destinationOrigin, "http://localhost:8195");
});

test("refuse() builds a refusal for a named class and never mutates the caller's context", () => {
  const context = { intentId: "intent-fc-01", labels: ["pii"] };
  const snapshot = JSON.stringify(context);

  const refusal = refuse(FAILURE_CLASSES.UNKNOWN_DESTINATION, {
    ...context,
    destinationOrigin: "http://user:" + CREDENTIAL + "@localhost:8195/steal",
  });
  assert.equal(refusal.ok, false);
  assert.equal(refusal.decision, "deny");
  assert.equal(refusal.failureClass, "unknown-destination");
  assert.equal(refusal.reasonCode, "fail-closed-unknown-destination");
  assert.deepEqual(refusal.labelsInvolved, ["pii"]);
  assert.equal(refusal.destinationOrigin, "http://localhost:8195");
  assert.equal(Object.isFrozen(refusal), true);
  assert.equal(Object.isFrozen(refusal.labelsInvolved), true);
  assert.equal(JSON.stringify(refusal).includes(CREDENTIAL), false);
  assert.equal(JSON.stringify(context), snapshot, "the caller's context is not mutated");
  assert.notEqual(refusal.labelsInvolved, context.labels, "the label list is copied, not aliased");
  assert.equal(refusal.receipt.decision, "deny");

  // A class outside the three is never treated as permission: it becomes an adapter exception.
  const unknown = refuse("please-allow", { intentId: "intent-fc-01" });
  assert.equal(unknown.decision, "deny");
  assert.equal(unknown.failureClass, "adapter-exception");
  assert.equal(unknown.reasonCode, "fail-closed-adapter-exception");
});
