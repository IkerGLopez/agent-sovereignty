// IT-CHOKE-02 — returned data is re-filtered on re-entry before it reaches the agent context
// (spec S2 / T-021; SEC-06, plan.md:218). Catalogue: IT-CHOKE-02 (plan.md:218, 342, 1976);
// MED-03 (plan.md:455); [G8] (plan.md:1976). Contracts: docs/contracts.md INV-4 (deny by
// default) and INV-13 (observability carries label names only).
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader; no
// network, no dependency. The browser-side DOM and storage half of the same assertion belongs to
// E2E-SCN-02 (T-034); this file proves the re-entry filter on the runtime's own path into agent
// context, the page-facing result and the trace.
// Runner: node --test tests/integration/choke-02.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  CALLER_SLY_DATA,
  FIELD_LABELS,
  LABELLED_FIELD,
  LABELLED_VALUE,
  LLM_ORIGIN,
  PEER_FOLDER,
  PEER_ORIGIN,
  PUBLIC_FIELD,
  PUBLIC_VALUE,
  SITE,
  acceptedSlyKeys,
  createFixture,
} from "./helpers/mediation-harness.mjs";
import { installEnforcement } from "../../adapters/enforcement/index.js";

const SITE_DESTINATIONS = [
  { destinationOrigin: SITE, action: "resolve-top", purpose: "compose" },
  { destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" },
];

test("IT-CHOKE-02 / E2E-SCN-02 / IT-FLOW-01 the peer's returned labelled field is filtered on re-entry before it reaches the agent context", async () => {
  // Baseline: without the adapter the runtime's own filters accept the peer's returned field.
  const baselineFixture = createFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = baselineFixture.loader;
  try {
    const baselineEngine = baselineFixture.createEngine();
    const baseline = await baselineEngine.runTurn("call the partner network", { slyData: CALLER_SLY_DATA });
    assert.deepEqual(acceptedSlyKeys(baselineEngine), [PUBLIC_FIELD, LABELLED_FIELD]);
    assert.deepEqual(baseline.slyData, { public_tag: "public-1", secret_score: "secret-42" });
  } finally {
    globalThis.fetch = realFetch;
  }

  const fixture = createFixture();
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const engine = fixture.createEngine();
    controller = installEnforcement(engine, {
      manifest: fixture.manifest,
      intentId: "intent-choke-02",
      fieldLabels: FIELD_LABELS,
      destinations: SITE_DESTINATIONS,
    });

    const result = await engine.runTurn("call the partner network", { slyData: CALLER_SLY_DATA });

    // The engagement happened (the peer was fetched and its session cached) while the labelled
    // field was not accepted into the caller's agent context: only the public field was.
    assert.ok(fixture.urlsFor(PEER_ORIGIN).length > 0);
    assert.equal(engine.registry.cache.size, 1);
    assert.deepEqual(acceptedSlyKeys(engine), [PUBLIC_FIELD]);

    // The re-filter ran before the runtime's own from_downstream filter and is receipted.
    assert.deepEqual(controller.receipts, [
      {
        kind: "field-refused",
        decision: "deny",
        reasonCode: "labelled-field-denied",
        labelsInvolved: ["pii"],
        intentId: "intent-choke-02:re-entry:http://localhost:8192",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        field: LABELLED_FIELD,
      },
    ]);

    // Rejected input left the stored data unchanged: the turn history is exactly the user
    // message and the answer, and the stored sly_data is the page's own declared fields (the
    // peer added no field of its own).
    assert.equal(engine.history.length, 2);
    assert.equal(engine.history[0].content, "call the partner network");
    assert.equal(typeof engine.history[1].content, "string");
    assert.deepEqual(engine.slyData, { ...CALLER_SLY_DATA });
    assert.deepEqual(result.slyData, { ...CALLER_SLY_DATA });

    // The labelled value is absent from the receipts, the attributions, the trace and the
    // history the model reads.
    const exposed = JSON.stringify({
      receipts: controller.receipts,
      attributions: controller.attributions,
      trace: engine.trace.events,
      history: engine.history,
    });
    assert.equal(exposed.includes(LABELLED_VALUE), false);

    // Second half: a peer's returned labelled field the page never held is dropped before the
    // caller receives it — the value appears in no returned object, stored state or trace.
    const session = await engine.resolveRemote(PEER_FOLDER, [], undefined);
    const returned = await session.invoke({
      user_message: { type: 2, text: "hand back these fields" },
      sly_data: { [PUBLIC_FIELD]: PUBLIC_VALUE, [LABELLED_FIELD]: LABELLED_VALUE },
      chat_filter: { chat_filter_type: "MINIMAL" },
    });
    assert.deepEqual(returned.slyData, { public_tag: "public-1" });
    assert.equal(
      JSON.stringify({ returned, trace: engine.trace.events, receipts: controller.receipts }).includes(LABELLED_VALUE),
      false,
    );
    assert.equal(controller.receipts.length, 2);
    assert.deepEqual(controller.receipts[1], controller.receipts[0]);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
