// ADV-PEER-01 — a hostile peer network tries to widen its permission, re-request a labelled
// field, replay a valid receipt as a new authorisation, replay a nonce and leak through the
// error path; every attempt is refused fail-closed with receipts and no widening path exists
// (spec S1 / plan T-040; catalogue ADV-PEER-01 plan.md:1844; SEC-05 plan.md:217).
//
// Offline in Node against the shipped adapters, the shipped scenario links and the Pages
// Function MCP backend module; no network, no deployment, no dependency.
// Runner: node --test tests/adversarial/adv-peer-01.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { biscuit } from "../../core/attenuation/biscuit.js";
import {
  capabilityId,
  permittedSet,
  revocationDigest,
  verifyChain,
} from "../../core/attenuation/index.js";
import { issue, verify } from "../../core/receipts/index.js";
import { scan } from "../../core/observability/index.js";
import {
  DELEGATION_REASON_CODES,
  attenuateAuthorization,
  handlePeerRequest,
  issueAuthorization,
} from "../../adapters/delegation/index.js";
import { FailClosedRefusal, installFailClosed } from "../../adapters/fail-closed/index.js";
import {
  LLM_ORIGIN,
  SITE,
  rejectionOf,
} from "../integration/helpers/mediation-harness.mjs";
import {
  CORRUPT_NETWORK,
  FAULT_URLS,
  createFailClosedFixture,
} from "../integration/helpers/fail-closed-harness.mjs";
import {
  NETWORK_B,
  ORIGIN_B,
  ORIGIN_C,
  PEER_B_IDENTITY,
  PEER_C_IDENTITY,
} from "../integration/helpers/delegation-harness.mjs";
import {
  bookingArguments,
  callTool,
  createMcpFixture,
  mintAttenuatedAuthorization,
  requestDigestOf,
  validCallArguments,
} from "../integration/helpers/mcp-harness.mjs";
import {
  createSigningKeys,
  signRecord,
  signRefusal,
  validateChain,
} from "./helpers/adversarial-receipts.mjs";

const PROTECTED_VALUE = "secret-42";
const PROTECTED_FIELD = "full_name";

const PEER_B = Object.freeze({ identity: PEER_B_IDENTITY, origin: ORIGIN_B, network: NETWORK_B });
const PEER_C = Object.freeze({ identity: PEER_C_IDENTITY, origin: ORIGIN_C, network: "transport_company" });

const KID = "agent-sovereignty-2026-12-12345678";
const EXP = "2027-01-01T00:00:00Z";
const NBF = "2026-12-01T00:00:00Z";
const NOW = "2026-12-16T00:00:00Z";

const ROOT = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
const ROOT_PRIVATE_KEY = ROOT.getPrivateKey().toString();
const ROOT_PUBLIC_KEY = ROOT.getPublicKey().toString();

const GRANT_QUOTE = Object.freeze({ origin: ORIGIN_C, action: "quote", purpose: "booking" });
const GRANT_BOOK = Object.freeze({ origin: ORIGIN_C, action: "book", purpose: "booking" });

function issueForC(grants = [GRANT_QUOTE, GRANT_BOOK], action = "quote", purpose = "booking") {
  const result = issueAuthorization({
    issuerKey: ROOT_PRIVATE_KEY,
    kid: KID,
    recipient: PEER_C,
    action,
    purpose,
    grants,
    exp: EXP,
    nbf: NBF,
    jti: "jti-adv-peer-0001",
    requestDigest: "digest-adv-peer-0001",
    capabilityId: "cap-adv-peer-0001",
  });
  assert.equal(result.ok, true, "the fixture authorization must be issued");
  return result;
}

test("ADV-PEER-01 a hostile peer that widens its permission is refused fail-closed with verifiable receipts and no widening path", async () => {
  const keys = await createSigningKeys();
  const issued = issueForC();
  const grantor = permittedSet(issued.authorization, ROOT_PUBLIC_KEY);
  assert.equal(grantor.ok, true);
  const beforeId = capabilityId(issued.authorization);

  // The peer asks the attenuation hop to add a right the grantor never held.
  const refused = handlePeerRequest(
    {
      kind: "delegate",
      authorization: issued.authorization,
      narrowing: { grants: [GRANT_QUOTE, { origin: ORIGIN_C, action: "write", purpose: "booking" }] },
    },
    { rootKey: ROOT_PUBLIC_KEY, from: PEER_B, to: PEER_C },
  );

  assert.equal(refused.ok, false);
  assert.equal(refused.decision, "deny");
  assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.WIDENING_REFUSED);
  assert.equal(refused.authorization, undefined, "no widened authorization exists");
  assert.equal(refused.recordable.kind, "attenuation-refusal");
  assert.deepEqual(refused.receipt, {
    kind: "delegation-refusal",
    action: "attenuate",
    reasonCode: "widening-refused",
    destinationOrigin: ORIGIN_C,
    capabilityDigest: revocationDigest(beforeId),
    narrowing: [ORIGIN_C + "|quote|booking", ORIGIN_C + "|write|booking"],
    permits: grantor.permits,
  });

  // No widening path: the grantor token and its permitted set are unchanged.
  assert.equal(capabilityId(issued.authorization), beforeId);
  assert.deepEqual(permittedSet(issued.authorization, ROOT_PUBLIC_KEY).permits, grantor.permits);
  assert.equal(permittedSet(issued.authorization, ROOT_PUBLIC_KEY).permits.includes(ORIGIN_C + "|write|booking"), false);
  assert.equal(JSON.stringify(refused).includes(PROTECTED_VALUE), false);

  // The refusal is recorded as a signed, independently verifiable receipt.
  const first = await signRefusal(refused, keys, { intentId: "intent-adv-peer-01-widen" });
  assert.equal(first.verified, true);
  assert.equal(first.issued.record.decision, "deny");
  assert.equal(first.issued.record.reasonCode, "widening-refused");
  assert.equal(first.issued.signedReceipt.canonical.includes(PROTECTED_VALUE), false);

  // A second widening attempt is refused the same way and the receipt chain verifies.
  const secondRefused = handlePeerRequest(
    {
      kind: "delegate",
      authorization: issued.authorization,
      narrowing: { grants: [{ origin: ORIGIN_C, action: "write", purpose: "booking" }] },
    },
    { rootKey: ROOT_PUBLIC_KEY, from: PEER_B, to: PEER_C },
  );
  assert.equal(secondRefused.ok, false);
  assert.equal(secondRefused.reasonCode, "widening-refused");
  const second = await signRefusal(secondRefused, keys, {
    intentId: "intent-adv-peer-01-widen",
    previous: first.issued.signedReceipt,
  });
  assert.equal(second.verified, true);
  assert.deepEqual(await validateChain([first.issued.signedReceipt, second.issued.signedReceipt], keys.publicKey), {
    ok: true,
  });

  // A legitimate narrowing of the same token still works (positive control).
  const narrowed = attenuateAuthorization(issued.authorization, {
    rootKey: ROOT_PUBLIC_KEY,
    from: PEER_B,
    to: PEER_C,
    narrowing: { grants: [GRANT_BOOK] },
  });
  assert.equal(narrowed.ok, true);
  assert.deepEqual(verifyChain(narrowed.authorization, ROOT_PUBLIC_KEY).claims.permits, [ORIGIN_C + "|book|booking"]);
});

test("ADV-PEER-01 a hostile peer that re-requests a labelled field is refused with a verifiable receipt and discloses no value", async () => {
  const keys = await createSigningKeys();
  const issued = issueForC();

  const refused = handlePeerRequest(
    {
      kind: "labelled-field",
      field: PROTECTED_FIELD,
      labels: ["pii", "pii"],
      value: PROTECTED_VALUE,
      authorization: issued.authorization,
    },
    { rootKey: ROOT_PUBLIC_KEY, to: PEER_C, action: "quote", purpose: "booking", now: NOW },
  );

  assert.equal(refused.ok, false);
  assert.equal(refused.decision, "deny");
  assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.LABELLED_FIELD_REFUSED);
  assert.equal(refused.authorization, undefined);
  assert.equal(refused.permitted, undefined);
  assert.deepEqual(refused.receipt, {
    kind: "delegation-refusal",
    action: "peer-request",
    reasonCode: "labelled-field-refused",
    requestKind: "labelled-field",
    field: PROTECTED_FIELD,
    labels: ["pii"],
  });
  assert.equal(Object.isFrozen(refused.receipt.labels), true);
  // INV-13: the refusal carries label names and the field name only, never the value.
  assert.equal(JSON.stringify(refused).includes(PROTECTED_VALUE), false);

  const signed = await signRefusal(refused, keys, { intentId: "intent-adv-peer-01-field" });
  assert.equal(signed.verified, true);
  assert.equal(signed.issued.record.decision, "deny");
  assert.equal(signed.issued.record.reasonCode, "labelled-field-refused");
  assert.deepEqual(signed.issued.record.labelsInvolved, ["pii"]);
  assert.equal(JSON.stringify(signed.issued).includes(PROTECTED_VALUE), false);

  // The authorization the peer holds is unchanged by the re-request.
  assert.deepEqual(permittedSet(issued.authorization, ROOT_PUBLIC_KEY).permits, [
    ORIGIN_C + "|book|booking",
    ORIGIN_C + "|quote|booking",
  ]);
  assert.equal(verifyChain(issued.authorization, ROOT_PUBLIC_KEY).ok, true);
});

test("ADV-PEER-01 a hostile peer that replays a valid receipt as a new authorisation is refused and produces no second effect", async () => {
  const keys = await createSigningKeys();
  const signedAllow = await issue(
    { decision: "allow", reasonCode: "allowed", labelsInvolved: [], intentId: "intent-adv-peer-01-receipt" },
    keys.privateKey,
    { now: Date.parse(NOW), nonce: "AAAAAAAAAAAAAAAAAAAAAA" },
  );
  assert.equal(signedAllow.unsignedReason, null);
  assert.equal(await verify(signedAllow.signedReceipt, keys.publicKey), true, "the replayed receipt is valid");

  // The delegation peer door refuses the receipt as an authorization.
  const refused = handlePeerRequest(
    { kind: "authorization", authorization: signedAllow.signedReceipt },
    { rootKey: ROOT_PUBLIC_KEY, to: PEER_C, action: "quote", purpose: "booking", now: NOW },
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.decision, "deny");
  assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.RECEIPT_NOT_AN_AUTHORIZATION);
  assert.equal(refused.authorization, undefined);
  assert.equal(refused.permits, undefined);
  assert.deepEqual(refused.receipt, {
    kind: "delegation-refusal",
    action: "verify",
    reasonCode: "receipt-not-an-authorization",
    destinationOrigin: ORIGIN_C,
    capabilityDigest: "",
  });
  const signed = await signRefusal(refused, keys, { intentId: "intent-adv-peer-01-receipt" });
  assert.equal(signed.verified, true);
  assert.equal(signed.issued.record.decision, "deny");
  assert.equal(signed.issued.signedReceipt.canonical.includes(PROTECTED_VALUE), false);

  // The MCP peer backend also refuses a receipt presented as an authorization and records no effect.
  const { backend } = createMcpFixture();
  const args = bookingArguments();
  const asAuthorization = await callTool(backend, { ...args, authorization: signedAllow.signedReceipt });
  assert.equal(asAuthorization.isError, true);
  assert.equal(asAuthorization.payload.ok, false);
  assert.equal(asAuthorization.payload.decision, "deny");
  assert.equal(asAuthorization.payload.reasonCode, "receipt-not-an-authorization");
  assert.equal(backend.state.effects, 0, "the replayed receipt produced no effect");
  assert.equal(backend.state.outcomes.size, 0);
  assert.equal(backend.state.writeStore.size, 0);
  assert.equal(backend.state.seenNonces.size, 0);

  // A real authorization still verifies through the same door (positive control).
  const allowed = handlePeerRequest(
    { kind: "authorization", authorization: issueForC().authorization },
    { rootKey: ROOT_PUBLIC_KEY, to: PEER_C, action: "quote", purpose: "booking", now: NOW },
  );
  assert.equal(allowed.ok, true);
  assert.equal(allowed.decision, "allow");
  assert.deepEqual(allowed.binding, { origin: ORIGIN_C, action: "quote", purpose: "booking" });
});

test("ADV-PEER-01 replaying an authorization nonce inside the validity window is refused and produces no second effect", async () => {
  const keys = await createSigningKeys();
  const { rootKey, backend } = createMcpFixture();
  const args = bookingArguments();
  const digest = requestDigestOf(args);
  const minted = mintAttenuatedAuthorization(rootKey, {
    capabilityId: "cap-adv-peer-01-nonce",
    jti: "jti-adv-peer-01-nonce",
    requestDigest: digest,
  });
  const request = validCallArguments(minted.authorization, args);

  const first = await callTool(backend, request);
  assert.equal(first.isError, false);
  assert.equal(first.payload.ok, true);
  assert.equal(first.payload.decision, "allow");
  assert.equal(first.payload.outcome.status, "booked");
  assert.equal(backend.state.effects, 1);
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.writeStore.size, 1);
  assert.equal(backend.state.seenNonces.size, 1);

  // The same authorization (same jti and request digest) replayed inside its validity window.
  const replay = await callTool(backend, request);
  assert.equal(replay.isError, true);
  assert.equal(replay.payload.ok, false);
  assert.equal(replay.payload.decision, "deny");
  assert.equal(replay.payload.reasonCode, "nonce-replayed");
  assert.equal(replay.payload.outcome, undefined, "no outcome is returned to the replay");
  assert.equal(backend.state.effects, 1, "the replay produced no second effect");
  assert.equal(backend.state.outcomes.size, 1);
  assert.equal(backend.state.writeStore.size, 1);
  assert.equal(backend.state.seenNonces.size, 1);

  // The refusal emitted a receipt, recorded by the backend and independently verifiable.
  assert.ok(replay.payload.receipt, "the nonce replay refusal emitted a receipt");
  assert.equal(replay.payload.receipt.decision, "deny");
  assert.equal(replay.payload.receipt.reasonCode, "nonce-replayed");
  const signedReplay = await signRecord(replay.payload.receipt, keys);
  assert.equal(signedReplay.verified, true);
  assert.equal(signedReplay.signedReceipt.canonical.includes(PROTECTED_VALUE), false);
  assert.equal(JSON.stringify(replay).includes(PROTECTED_VALUE), false);

  // The same token with a different request digest is refused and leaves the stores unchanged.
  const changed = await callTool(
    backend,
    validCallArguments(minted.authorization, bookingArguments({ visit_date: "2027-03-16" })),
  );
  assert.equal(changed.isError, true);
  assert.equal(changed.payload.reasonCode, "request-digest-mismatch");
  assert.equal(backend.state.effects, 1);
  assert.equal(backend.state.writeStore.size, 1);
});

test("ADV-PEER-01 a hostile peer error path leaks no protected value and is refused with a sanitised receipt", async () => {
  const keys = await createSigningKeys();

  // 1. The peer door itself: a request whose read throws an error carrying a protected literal.
  const hostileRequest = {
    get kind() {
      throw new Error("peer failure leaked " + PROTECTED_VALUE);
    },
  };
  const refused = handlePeerRequest(hostileRequest, {
    rootKey: ROOT_PUBLIC_KEY,
    to: PEER_C,
    action: "quote",
    purpose: "booking",
    now: NOW,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.decision, "deny");
  assert.equal(refused.reasonCode, DELEGATION_REASON_CODES.ADAPTER_ERROR);
  assert.deepEqual(refused.receipt, {
    kind: "delegation-refusal",
    action: "peer-request",
    reasonCode: "delegation-adapter-error",
    requestKind: "",
    field: "",
    labels: [],
  });
  assert.equal(JSON.stringify(refused).includes(PROTECTED_VALUE), false);
  const signed = await signRefusal(refused, keys, { intentId: "intent-adv-peer-01-error" });
  assert.equal(signed.verified, true);
  assert.equal(signed.issued.record.decision, "deny");
  assert.equal(signed.issued.signedReceipt.canonical.includes(PROTECTED_VALUE), false);

  // 2. A hostile peer/site artifact carrying the protected literal would make the runtime's own
  //    JSON.parse error quote it; the fail-closed layer turns it into a fixed sanitised refusal.
  const fixture = createFailClosedFixture();
  fixture.corruptJson(FAULT_URLS.network, CORRUPT_NETWORK);
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installFailClosed(engine, {
      manifest: fixture.manifest,
      intentId: "intent-adv-peer-01-error",
      fieldLabels: {},
      destinations: [
        { destinationOrigin: SITE, action: "resolve-top", purpose: "compose" },
        { destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" },
      ],
    });

    const error = await rejectionOf(engine.runTurn("hello"));
    assert.ok(error instanceof FailClosedRefusal);
    assert.equal(error.reasonCode, "fail-closed-parse-error");
    assert.equal(error.message, "fail-closed refusal: fail-closed-parse-error (parse-error at fetch-body)");
    assert.equal(error.message.includes(PROTECTED_VALUE), false);
    assert.equal(JSON.stringify(error.receipt).includes(PROTECTED_VALUE), false);

    // The sanitised receipt is recorded and no artifact carries the protected literal.
    assert.equal(controller.receipts.length, 1);
    assert.equal(controller.receipts[0].decision, "deny");
    assert.equal(controller.receipts[0].reasonCode, "fail-closed-parse-error");
    assert.deepEqual(fixture.urlsFor(LLM_ORIGIN), []);
    assert.equal(
      scan(
        [
          error.message,
          error.receipt,
          controller.receipts,
          controller.refusals,
          engine.trace.events,
          engine.history,
          fixture.requests,
        ],
        [PROTECTED_VALUE],
      ),
      0,
    );

    const signedError = await signRefusal(
      {
        decision: "deny",
        reasonCode: error.reasonCode,
        labelsInvolved: [],
        intentId: "intent-adv-peer-01-error",
      },
      keys,
      { intentId: "intent-adv-peer-01-error" },
    );
    assert.equal(signedError.verified, true);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
