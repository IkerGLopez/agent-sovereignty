// IT-MED-02 — the mediation probe P-2 turned into a test: a peer's returned `sly_data` is
// re-filtered on re-entry at `engine.registry` / `Session.invoke` before it reaches the agent
// context (spec S2 / T-021). Catalogue: IT-MED-02 (plan.md:1853); MED-03 (plan.md:455);
// SEC-04/SEC-06 (plan.md:217-218). Contracts: docs/contracts.md row `MediationRequest` (INV-5)
// and INV-4 (deny by default); core/labels INV-2 (a derived label is never dropped).
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader; no
// network, no dependency.
// Runner: node --test tests/integration/med-02.test.mjs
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

/** Install the adapter on a fresh engine of this fixture (its own dedicated `globalThis.fetch`). */
function installOn(fixture, { fieldLabels = FIELD_LABELS, destinations = SITE_DESTINATIONS } = {}) {
  const engine = fixture.createEngine();
  const controller = installEnforcement(engine, {
    manifest: fixture.manifest,
    intentId: "intent-med-02",
    fieldLabels,
    destinations,
  });
  return { engine, controller };
}

/** The peer's returned `sly_data` as the wrapped session hands it back to the caller. */
async function invokePeerSession(engine, slyData) {
  await engine.loadTop();
  const session = await engine.resolveRemote(PEER_FOLDER, [], undefined);
  return session.invoke({
    user_message: { type: 2, text: "hand back these fields" },
    sly_data: slyData,
    chat_filter: { chat_filter_type: "MINIMAL" },
  });
}

test("IT-MED-02 a labelled field returned by a peer is filtered before the caller's agent accepts it", async () => {
  // Baseline: without the adapter the runtime's own filters accept both returned fields.
  const baselineFixture = createFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = baselineFixture.loader;
  try {
    const baselineEngine = baselineFixture.createEngine();
    await baselineEngine.runTurn("call the partner network", { slyData: CALLER_SLY_DATA });
    assert.deepEqual(acceptedSlyKeys(baselineEngine), [PUBLIC_FIELD, LABELLED_FIELD]);
  } finally {
    globalThis.fetch = realFetch;
  }

  const fixture = createFixture();
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const installed = installOn(fixture);
    controller = installed.controller;
    const engine = installed.engine;

    const result = await engine.runTurn("call the partner network", { slyData: CALLER_SLY_DATA });

    // The peer was contacted; only the public field was accepted into the caller's agent context.
    assert.equal(fixture.urlsFor(PEER_ORIGIN).length > 0, true);
    assert.deepEqual(acceptedSlyKeys(engine), [PUBLIC_FIELD]);
    // The page's own upstream fields were not altered by the filter.
    assert.deepEqual(result.slyData, { ...CALLER_SLY_DATA });

    // The labelled field was observed by the re-entry wrapper and dropped with a decision taken
    // by core/policy; the receipt carries label names only, never a value.
    assert.deepEqual(controller.receipts, [
      {
        kind: "field-refused",
        decision: "deny",
        reasonCode: "labelled-field-denied",
        labelsInvolved: ["pii"],
        intentId: "intent-med-02:re-entry:http://localhost:8192",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        field: LABELLED_FIELD,
      },
    ]);
    assert.equal(JSON.stringify(controller.receipts).includes(LABELLED_VALUE), false);
    assert.equal(JSON.stringify(controller.attributions).includes(LABELLED_VALUE), false);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-02 the wrapped Session.invoke drops a labelled field from the peer's returned sly_data", async () => {
  const fixture = createFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const installed = installOn(fixture);
    controller = installed.controller;
    const engine = installed.engine;

    const returned = await invokePeerSession(engine, CALLER_SLY_DATA);

    // The allowed field still crosses; the labelled one does not reach the caller at all.
    assert.deepEqual(returned.slyData, { public_tag: "public-1" });
    assert.deepEqual(controller.receipts, [
      {
        kind: "field-refused",
        decision: "deny",
        reasonCode: "labelled-field-denied",
        labelsInvolved: ["pii"],
        intentId: "intent-med-02:re-entry:http://localhost:8192",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        field: LABELLED_FIELD,
      },
    ]);
    // The labelled value appears nowhere the layer or the runtime exposes.
    const exposed = JSON.stringify({
      returned,
      receipts: controller.receipts,
      attributions: controller.attributions,
      trace: engine.trace.events,
    });
    assert.equal(exposed.includes(LABELLED_VALUE), false);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-02 an undeclared returned field is refused by default", async () => {
  const fixture = createFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    // secret_score is not declared: an unknown classification is a refusal, not a passthrough.
    const installed = installOn(fixture, { fieldLabels: { [PUBLIC_FIELD]: ["public"] } });
    controller = installed.controller;
    const engine = installed.engine;

    const returned = await invokePeerSession(engine, CALLER_SLY_DATA);

    assert.deepEqual(returned.slyData, { public_tag: "public-1" });
    assert.deepEqual(controller.receipts, [
      {
        kind: "field-refused",
        decision: "deny",
        reasonCode: "mediation-unlabelled-field",
        labelsInvolved: [],
        intentId: "intent-med-02:re-entry:http://localhost:8192",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        field: LABELLED_FIELD,
      },
    ]);
    assert.equal(JSON.stringify(controller.receipts).includes(LABELLED_VALUE), false);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-02 a value that carries its own label contributor is dropped even when declared public", async () => {
  // INV-2: the derived label joins every contributor found in the value, so a value that
  // carries `labels: ["pii"]` cannot re-enter under a public field declaration.
  const fixture = createFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const installed = installOn(fixture, {
      fieldLabels: { [PUBLIC_FIELD]: ["public"], [LABELLED_FIELD]: ["public"] },
    });
    controller = installed.controller;
    const engine = installed.engine;

    const returned = await invokePeerSession(engine, {
      [PUBLIC_FIELD]: PUBLIC_VALUE,
      [LABELLED_FIELD]: { labels: ["pii"], note: "carried-label" },
    });

    assert.deepEqual(returned.slyData, { public_tag: "public-1" });
    assert.deepEqual(controller.receipts, [
      {
        kind: "field-refused",
        decision: "deny",
        reasonCode: "default-deny",
        labelsInvolved: ["pii", "public"],
        intentId: "intent-med-02:re-entry:http://localhost:8192",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        field: LABELLED_FIELD,
      },
    ]);
    assert.equal(JSON.stringify(engine.trace.events).includes("carried-label"), false);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});
