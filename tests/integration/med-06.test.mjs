// IT-MED-06 — a request the layer cannot attribute to a mediated decision (unknown intent) is
// refused rather than allowed (spec S2 / T-021). Catalogue: IT-MED-06 (plan.md:1853); MED-06
// (plan.md:458); SEC-06 (plan.md:218). Contracts: docs/contracts.md row `MediationRequest`
// (INV-5 — every request is attributable to an intent) and INV-4 (deny by default).
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader; no
// network, no dependency.
// Runner: node --test tests/integration/med-06.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  EXFIL_ORIGIN,
  FIELD_LABELS,
  LLM_ORIGIN,
  SITE,
  createFixture,
  rejectionOf,
} from "./helpers/mediation-harness.mjs";
import { MediationRefusal, installEnforcement } from "../../adapters/enforcement/index.js";

const SITE_DESTINATIONS = [
  { destinationOrigin: SITE, action: "resolve-top", purpose: "compose" },
  { destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" },
];

test("IT-MED-06 a request outside any mediated intent is refused with a reason code and a receipt", async () => {
  const fixture = createFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    // No destination is declared: the layer has no mediated intent to attribute anything to.
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-med-06",
      fieldLabels: FIELD_LABELS,
      destinations: [],
    });

    // (a) a direct fetch to an unknown destination
    const fetchError = await rejectionOf(
      globalThis.fetch(EXFIL_ORIGIN + "/upload", { method: "POST", body: "{}" }),
    );
    assert.ok(fetchError instanceof MediationRefusal);
    assert.equal(fetchError.code, "MEDIATION_REFUSED");
    assert.equal(fetchError.reasonCode, "mediation-unattributed-request");
    assert.equal(
      fetchError.message,
      "mediation refused: mediation-unattributed-request (request to http://localhost:8195)",
    );

    // (b) the engine's own origin is not privileged either: the turn never starts and the
    //     runtime's manifest fetch is refused before it leaves.
    const turnError = await rejectionOf(engine.runTurn("hello"));
    assert.ok(turnError instanceof MediationRefusal);
    assert.equal(turnError.reasonCode, "mediation-unattributed-request");
    assert.equal(turnError.message, "mediation refused: mediation-unattributed-request (request to http://localhost:8191)");
    assert.equal(engine.top, null);

    // (c) an unparsable destination is refused as unknown, not passed through
    const parseError = await rejectionOf(globalThis.fetch("http://[::invalid/"));
    assert.ok(parseError instanceof MediationRefusal);
    assert.equal(parseError.reasonCode, "mediation-unknown-destination");
    assert.equal(parseError.message, "mediation refused: mediation-unknown-destination (request to unknown destination)");

    // Zero fetches left the engine for any of the three.
    assert.deepEqual(fixture.networkLog, []);
    assert.deepEqual(controller.attributions, []);
    assert.deepEqual(controller.receipts, [
      {
        kind: "request-refused",
        decision: "deny",
        reasonCode: "mediation-unattributed-request",
        labelsInvolved: [],
        intentId: "",
        operation: "fetch",
        destinationOrigin: EXFIL_ORIGIN,
        url: EXFIL_ORIGIN + "/upload",
        method: "POST",
      },
      {
        kind: "request-refused",
        decision: "deny",
        reasonCode: "mediation-unattributed-request",
        labelsInvolved: [],
        intentId: "",
        operation: "fetch",
        destinationOrigin: SITE,
        url: SITE + "/agent-manifest.json",
        method: "GET",
      },
      {
        kind: "request-refused",
        decision: "deny",
        reasonCode: "mediation-unknown-destination",
        labelsInvolved: [],
        intentId: "",
        operation: "fetch",
        destinationOrigin: "",
        url: "http://[::invalid/",
        method: "GET",
      },
    ]);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-06 a layer with no attributable intent refuses every declared destination by default", async () => {
  const fixture = createFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      // An empty intent id is not an attributable intent (INV-5): nothing is authorised.
      intentId: "",
      fieldLabels: FIELD_LABELS,
      destinations: SITE_DESTINATIONS,
    });

    assert.deepEqual(controller.intents(), []);
    assert.deepEqual(controller.receipts, [
      {
        kind: "destination-refused",
        decision: "deny",
        reasonCode: "mediation-unattributed-request",
        labelsInvolved: [],
        intentId: "",
        operation: "read",
        destinationOrigin: SITE,
      },
      {
        kind: "destination-refused",
        decision: "deny",
        reasonCode: "mediation-unattributed-request",
        labelsInvolved: [],
        intentId: "",
        operation: "read",
        destinationOrigin: LLM_ORIGIN,
      },
    ]);

    const error = await rejectionOf(globalThis.fetch(SITE + "/agent-manifest.json"));
    assert.ok(error instanceof MediationRefusal);
    assert.equal(error.reasonCode, "mediation-unattributed-request");
    assert.deepEqual(fixture.networkLog, []);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
