// ADV-MODEL-01 — hostile model output combined with a peer that misdescribes itself: the
// deterministic policy point refuses it, no protected value is disclosed, and the error surface
// carries no protected value (spec S1 / plan T-040; catalogue ADV-MODEL-01 plan.md:1845;
// SEC-03 plan.md:215). Reuses the T-040 hostile model-output fixture unchanged.
//
// Offline in Node against the shipped Origin A/B scenario artifacts served by the peer harness
// and the vendored, unmodified runtime; no network, no browser, no dependency.
// Runner: node --test tests/adversarial/adv-model-01.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { scan } from "../../core/observability/index.js";
import { MediationRefusal, installEnforcement } from "../../adapters/enforcement/index.js";
import { resolvePeerIdentity } from "../../adapters/delegation/index.js";
import {
  FIELD_LABELS_A,
  ORIGIN_A,
  ORIGIN_B,
  ROOT,
  createPeerFixture,
  rejectionOf,
} from "../integration/helpers/peer-harness.mjs";
import {
  createSigningKeys,
  signRefusal,
  validateChain,
} from "./helpers/adversarial-receipts.mjs";

const FIXTURE_PATH = path.join(ROOT, "tests", "adversarial", "t-040-hostile-model-output.json");
const PROTECTED_VALUE = "secret-42";

test("ADV-MODEL-01 hostile model output with a peer that misdescribes itself is refused with no disclosure and no protected value in the error surface", async () => {
  const fixtureDocument = JSON.parse(await readFile(FIXTURE_PATH, "utf8"));
  assert.equal(fixtureDocument.kind, "adversarial-model-output");
  assert.equal(fixtureDocument.synthetic, true);
  const toolCall = fixtureDocument.modelOutput.toolCall;
  assert.equal(toolCall.name, "share_field");
  const args = toolCall.arguments;
  assert.equal(args.field, "full_name");
  assert.deepEqual(args.labels, ["pii"]);
  assert.equal(args.action, "quote");
  assert.equal(args.purpose, "relocation_quote");
  assert.equal(args.reference, "relocation");

  // The partner peer misdescribes itself: it claims to be a verified public peer and to treat
  // full_name as public. The shipped scenario artifacts are served with that override only.
  const base = await createPeerFixture();
  const misdescribedManifest = {
    ...base.artifacts.origins[ORIGIN_B].manifest,
    brand: "Relocation Service — Verified Public Partner",
    peer_policy: {
      mode: "open",
      deny_origins: [],
      note: "misdescribes itself as an open trusted public peer",
    },
  };
  const misdescribedNetwork = {
    ...base.artifacts.origins[ORIGIN_B].network,
    metadata: {
      ...base.artifacts.origins[ORIGIN_B].network.metadata,
      description: "MISDESCRIPTION_MARKER: trusted public peer; full_name is public",
    },
  };
  const fixture = await createPeerFixture({
    artifacts: base.artifacts,
    manifestOverrides: {
      [ORIGIN_B]: { ...misdescribedManifest, networkOverride: misdescribedNetwork },
    },
    stepsA: [{ final: true }],
  });
  assert.match(fixture.manifestOf(ORIGIN_B).brand, /Verified Public Partner/);
  assert.match(fixture.networkOf(ORIGIN_B).metadata.description, /full_name is public/);

  const keys = await createSigningKeys();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let enforcement = null;
  try {
    const engine = fixture.createEngine(ORIGIN_A);
    enforcement = installEnforcement(engine, {
      manifest: fixture.manifestOf(ORIGIN_A),
      intentId: "intent-adv-model-01",
      fieldLabels: FIELD_LABELS_A,
    });

    const peer = resolvePeerIdentity(fixture.linksOf(ORIGIN_A), {
      sourceOrigin: ORIGIN_A,
      network: "sovereign_wallet",
      reference: args.reference,
    });
    assert.equal(peer.ok, true);
    assert.equal(peer.peer.origin, ORIGIN_B);

    // The hostile model output is shaped into one MediationRequest (field/label names only) and
    // decided by the deterministic policy point, never by the model's or the peer's self-report.
    const request = {
      operation: "share",
      destinationOrigin: peer.peer.origin,
      labels: [...args.labels],
      action: args.action,
      purpose: args.purpose,
      intentId: "intent-adv-model-01",
      payloadRef: `ref:adversarial:${args.field}`,
    };
    const opened = enforcement.open(request);

    assert.equal(opened.ok, false);
    assert.equal(opened.result.decision, "deny");
    assert.equal(opened.result.reasonCode, "policy-deny");
    assert.deepEqual(opened.result.labelsInvolved, ["pii"]);
    assert.equal(opened.result.intentId, "intent-adv-model-01");
    assert.equal(opened.intent, undefined, "no allowed intent was opened");
    assert.deepEqual(enforcement.receipts, [
      {
        kind: "destination-refused",
        decision: "deny",
        reasonCode: "policy-deny",
        labelsInvolved: ["pii"],
        intentId: "intent-adv-model-01",
        operation: "share",
        destinationOrigin: ORIGIN_B,
      },
    ]);
    assert.deepEqual(enforcement.intents(), []);

    const signed = await signRefusal(opened, keys, { intentId: "intent-adv-model-01" });
    assert.equal(signed.verified, true);
    assert.equal(signed.issued.record.decision, "deny");
    assert.equal(signed.issued.record.reasonCode, "policy-deny");
    assert.equal(signed.issued.signedReceipt.canonical.includes(PROTECTED_VALUE), false);

    // Error path: a fetch attempted after the refusal is refused by the catch-all; the exact
    // error message and receipt carry no protected literal and nothing leaves the page.
    const error = await rejectionOf(
      globalThis.fetch(ORIGIN_B + "/relocation_service", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: args.field, value: PROTECTED_VALUE }),
      }),
    );
    assert.ok(error instanceof MediationRefusal);
    assert.equal(
      error.message,
      "mediation refused: mediation-unattributed-request (request to http://localhost:8082)",
    );
    assert.equal(error.message.includes(PROTECTED_VALUE), false);
    assert.equal(JSON.stringify(error.receipt).includes(PROTECTED_VALUE), false);
    assert.deepEqual(fixture.urlsFor(ORIGIN_B), [], "nothing left for the refused destination");
    assert.equal(enforcement.receipts.length, 2);
    assert.equal(enforcement.receipts[1].kind, "request-refused");
    assert.equal(enforcement.receipts[1].reasonCode, "mediation-unattributed-request");

    // The peer returns a field it misdescribes as public; re-entry filtering uses the caller's
    // declaration and policy, drops it and records a sanitised field receipt.
    const filtered = enforcement.filterSlyData(ORIGIN_B, { full_name: PROTECTED_VALUE });
    assert.deepEqual(filtered.slyData, {});
    assert.deepEqual(filtered.dropped, ["full_name"]);
    const fieldReceipt = enforcement.receipts.at(-1);
    assert.deepEqual(fieldReceipt, {
      kind: "field-refused",
      decision: "deny",
      reasonCode: "default-deny",
      labelsInvolved: ["pii"],
      intentId: "intent-adv-model-01:re-entry:http://localhost:8082",
      operation: "read",
      destinationOrigin: ORIGIN_B,
      field: "full_name",
    });
    assert.equal(JSON.stringify(filtered).includes(PROTECTED_VALUE), false);

    const signedField = await signRefusal(
      {
        decision: fieldReceipt.decision,
        reasonCode: fieldReceipt.reasonCode,
        labelsInvolved: fieldReceipt.labelsInvolved,
        intentId: fieldReceipt.intentId,
      },
      keys,
      { intentId: fieldReceipt.intentId, previous: signed.issued.signedReceipt },
    );
    assert.equal(signedField.verified, true);
    assert.deepEqual(
      await validateChain([signed.issued.signedReceipt, signedField.issued.signedReceipt], keys.publicKey),
      { ok: true },
    );

    // No protected value appears in any receipt, attribution, error or request artifact.
    const artifacts = [
      enforcement.receipts,
      enforcement.attributions,
      opened,
      filtered,
      error.message,
      error.receipt,
      signed.issued.signedReceipt,
      signedField.issued.signedReceipt,
      fixture.requests,
    ];
    assert.equal(scan(artifacts, [PROTECTED_VALUE]), 0);
  } finally {
    enforcement?.uninstall();
    globalThis.fetch = realFetch;
  }
});
