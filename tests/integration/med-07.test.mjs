// IT-MED-07 — concurrency inside the runtime's `maxConcurrency: 4` and the 90 s composition
// deadline (spec S8 / T-027). Clauses: MED-07 (plan.md:459), IT-MED-07 (plan.md:1854),
// NFR-09 (the layer adds no remote call); simplification S-v drops the "two concurrent turns
// competing for the remote budget" case because that counter is the runtime's own.
// Contracts: docs/contracts.md INV-4 (deny by default) and INV-13 (a receipt holds label names,
// field names and reason codes only, never a value).
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader
// (tests/integration/helpers/enforcement-concurrency.mjs); no network, no dependency.
// Runner: node --test tests/integration/med-07.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  FIELD_LABELS,
  LLM_ORIGIN,
  PEER_FOLDER,
  PEER_ORIGIN,
  PEER_TOOL,
  POLICY,
  PUBLIC_FIELD,
  PUBLIC_VALUE,
  SITE,
  createConcurrencyFixture,
  policyDenying,
  rejectionOf,
} from "./helpers/enforcement-concurrency.mjs";
import { MediationRefusal, installEnforcement } from "../../adapters/enforcement/index.js";

/** The destinations the fixture's declared policy permits for a mediated read. */
const DESTINATIONS = Object.freeze([
  Object.freeze({ destinationOrigin: SITE, action: "resolve-top", purpose: "compose" }),
  Object.freeze({ destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" }),
  Object.freeze({ destinationOrigin: PEER_ORIGIN, action: "resolve-remote", purpose: "compose" }),
]);

/** The capability of one `engine.resolveRemote` mediation of the fixture's partner network. */
const PEER_CAPABILITY = Object.freeze({
  operation: "read",
  action: "resolve-remote",
  purpose: "compose",
  intentId: "intent-med-07:resolve-remote:http://localhost:8192",
  destinationOrigin: PEER_ORIGIN,
  labels: Object.freeze([]),
});

/** Install the adapter on one engine of the fixture. */
function installOn(fixture, options = {}) {
  const engine = fixture.createEngine();
  const controller = installEnforcement(engine, {
    manifest: fixture.manifest,
    intentId: "intent-med-07",
    fieldLabels: FIELD_LABELS,
    destinations: DESTINATIONS,
    ...options,
  });
  return { engine, controller };
}

test("IT-MED-07 parallel mediations of one capability yield at most one effect and no double spend", async () => {
  // --- Part A: four parallel mediations of one capability (the runtime's maxConcurrency: 4) ---
  const manifestUrl = PEER_ORIGIN + "/agent-manifest.json";
  const fixture = createConcurrencyFixture({ gateUrls: [manifestUrl] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const installed = installOn(fixture);
    controller = installed.controller;
    const engine = installed.engine;
    await engine.loadTop();
    const topBefore = engine.top;
    const attributionsBefore = controller.attributions.length;

    // Four parallel mediations of the one peer capability; the first request is held in flight.
    const contenders = Array.from({ length: 4 }, () => engine.resolveRemote(PEER_FOLDER, [], undefined));
    const denied = await Promise.allSettled(contenders.slice(1));

    // Three of the four are refused before their effect: the exact refusal, code and message.
    for (const settled of denied) {
      assert.equal(settled.status, "rejected");
      const error = settled.reason;
      assert.ok(error instanceof MediationRefusal);
      assert.equal(error.name, "MediationRefusal");
      assert.equal(error.code, "MEDIATION_REFUSED");
      assert.equal(error.reasonCode, "mediation-capability-in-flight");
      assert.equal(error.message, "mediation refused: mediation-capability-in-flight (request to http://localhost:8192)");
    }
    // One effect left the engine, issued with redirect: "manual"; the other three produced zero
    // fetches, so the third-party call is spent once and at most one effect happened.
    assert.deepEqual(
      fixture.log.filter((entry) => entry.url.startsWith(PEER_ORIGIN)).map((entry) => [entry.url, entry.method, entry.redirect]),
      [[manifestUrl, "GET", "manual"]],
    );
    assert.equal(fixture.log.filter((entry) => entry.url.startsWith(PEER_ORIGIN)).length, 1);

    // One frozen state snapshot holds the in-flight claim while the decision is being enforced.
    const mid = controller.snapshot();
    assert.equal(Object.isFrozen(mid), true);
    assert.equal(Object.isFrozen(mid.claims), true);
    assert.equal(Object.isFrozen(mid.revoked), true);
    assert.deepEqual(mid, {
      revision: 0,
      policy: POLICY,
      revoked: [],
      claims: [PEER_CAPABILITY],
    });

    // The three parallel mediations each got their decision over the same snapshot (revision 0)
    // and each refusal is receipted with names and reason codes only.
    const refusal = {
      kind: "request-refused",
      decision: "deny",
      reasonCode: "mediation-capability-in-flight",
      labelsInvolved: [],
      intentId: PEER_CAPABILITY.intentId,
      operation: "fetch",
      destinationOrigin: PEER_ORIGIN,
      url: manifestUrl,
      method: "GET",
    };
    assert.deepEqual(controller.receipts, [refusal, refusal, refusal]);
    assert.deepEqual(controller.attributions.slice(attributionsBefore), [
      {
        url: manifestUrl,
        method: "GET",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        intentId: PEER_CAPABILITY.intentId,
        decision: "allow",
        reasonCode: "policy-allow",
      },
    ]);
    // The rejected contenders left stored engine state untouched: no session cached, top intact.
    assert.equal(engine.registry.cache.size, 0);
    assert.equal(engine.top, topBefore);

    // The one permitted effect completes; its sequential continuation (the peer's HOCON fetch)
    // still works, because the claim is released when the effect settles.
    fixture.release(manifestUrl);
    const session = await contenders[0];
    assert.equal(typeof session.invoke, "function");

    assert.deepEqual(
      fixture.log.filter((entry) => entry.url.startsWith(PEER_ORIGIN)).map((entry) => [entry.url, entry.method, entry.redirect]),
      [
        [manifestUrl, "GET", "manual"],
        [PEER_ORIGIN + "/peer_net.network.json", "GET", "manual"],
        [PEER_ORIGIN + "/links.json", "GET", "manual"],
      ],
    );
    assert.equal(engine.registry.cache.size, 1);
    assert.deepEqual(controller.snapshot(), { revision: 0, policy: POLICY, revoked: [], claims: [] });
    assert.deepEqual(controller.attributions.slice(attributionsBefore), [
      {
        url: manifestUrl,
        method: "GET",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        intentId: PEER_CAPABILITY.intentId,
        decision: "allow",
        reasonCode: "policy-allow",
      },
      {
        url: PEER_ORIGIN + "/peer_net.network.json",
        method: "GET",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        intentId: PEER_CAPABILITY.intentId,
        decision: "allow",
        reasonCode: "policy-allow",
      },
      {
        url: PEER_ORIGIN + "/links.json",
        method: "GET",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        intentId: PEER_CAPABILITY.intentId,
        decision: "allow",
        reasonCode: "policy-allow",
      },
    ]);
    assert.deepEqual(controller.receipts, [refusal, refusal, refusal]);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }

  // --- Part B: the runtime's own parallel dispatch inside maxConcurrency: 4, 90 s deadline ---
  const parallelFixture = createConcurrencyFixture({
    frontSteps: [{ final: true }, { final: true }, { final: true }, { final: true }, { final: true }],
    parallelToolCalls: [
      { name: PEER_TOOL, arguments: { request: "one" } },
      { name: PEER_TOOL, arguments: { request: "two" } },
      { name: PEER_TOOL, arguments: { request: "three" } },
      { name: PEER_TOOL, arguments: { request: "four" } },
    ],
  });
  globalThis.fetch = parallelFixture.loader;
  let parallelController = null;
  try {
    const installed = installOn(parallelFixture);
    parallelController = installed.controller;
    const engine = installed.engine;

    const result = await engine.runTurn("consult the partner four times at once", {
      slyData: { [PUBLIC_FIELD]: PUBLIC_VALUE },
    });

    // The four tool calls really were requested in one model step and dispatched in parallel.
    assert.equal(parallelFixture.parallelServed, true);
    assert.match(result.text, /^final: /);

    // The runtime's own remote budget is spent once: three calls are skipped by its counter at
    // remoteCalls === 1 and exactly one peer consultation (one manifest fetch) reached the wire.
    const limitNotes = engine.trace.events.filter(
      (event) => event.phase === "note" && event.kind === "composition_limit",
    );
    assert.equal(limitNotes.length, 3);
    for (const note of limitNotes) {
      assert.equal(note.reason, "that network was already consulted for this query");
      assert.equal(note.remoteCalls, 1);
      assert.equal(note.target, PEER_FOLDER);
    }
    assert.equal(
      parallelFixture.urlsFor(PEER_ORIGIN).filter((entry) => entry.url === PEER_ORIGIN + "/agent-manifest.json").length,
      1,
    );
    // The layer added no remote call (NFR-09) and refused nothing itself: the one effect was
    // attributed and permitted, and the turn finished inside the 90 s composition deadline.
    assert.deepEqual(parallelController.receipts, []);
    assert.equal(parallelController.attributions.every((entry) => entry.decision === "allow"), true);
    const runEnds = engine.trace.events.filter((event) => event.phase === "end" && event.kind === "run");
    assert.equal(runEnds.length, 1);
    assert.equal(runEnds[0].status, "ok");
    assert.equal(runEnds[0].durationMs < 90_000, true);
    assert.deepEqual(parallelController.snapshot().claims, []);
  } finally {
    parallelController?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-07 a revocation arriving while a mediated operation is in flight denies the next effect", async () => {
  const manifestUrl = PEER_ORIGIN + "/agent-manifest.json";
  const fixture = createConcurrencyFixture({ gateUrls: [manifestUrl] });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let controller = null;
  try {
    const installed = installOn(fixture);
    controller = installed.controller;
    const engine = installed.engine;
    await engine.loadTop();
    const topBefore = engine.top;
    const attributionsBefore = controller.attributions.length;

    // The mediated operation is in flight: its first request is issued and held by the gate.
    const inFlight = engine.resolveRemote(PEER_FOLDER, [], undefined);
    inFlight.catch(() => {});
    assert.equal(fixture.log.filter((entry) => entry.url.startsWith(PEER_ORIGIN)).length, 1);
    assert.deepEqual(controller.snapshot().claims, [PEER_CAPABILITY]);

    // The revocation lands in flight: a new snapshot with revision 1, the claim still held.
    const revoked = controller.revoke({ destinationOrigin: PEER_ORIGIN });
    assert.equal(revoked.revision, 1);
    assert.deepEqual(revoked.revoked, [{ destinationOrigin: PEER_ORIGIN }]);
    assert.deepEqual(revoked.claims, [PEER_CAPABILITY]);
    assert.equal(revoked.policy, POLICY);

    // The next effect of the in-flight operation (the peer's HOCON fetch) is denied on the
    // current snapshot: zero fetches, one receipt, no session stored.
    fixture.release(manifestUrl);
    const error = await rejectionOf(inFlight);
    assert.ok(error instanceof MediationRefusal);
    assert.equal(error.name, "MediationRefusal");
    assert.equal(error.code, "MEDIATION_REFUSED");
    assert.equal(error.reasonCode, "mediation-capability-revoked");
    assert.equal(error.message, "mediation refused: mediation-capability-revoked (request to http://localhost:8192)");
    assert.deepEqual(
      fixture.log.filter((entry) => entry.url.startsWith(PEER_ORIGIN)).map((entry) => [entry.url, entry.method, entry.redirect]),
      [[manifestUrl, "GET", "manual"]],
    );
    assert.equal(engine.registry.cache.size, 0);
    assert.equal(engine.top, topBefore);
    const hoconRefusal = {
      kind: "request-refused",
      decision: "deny",
      reasonCode: "mediation-capability-revoked",
      labelsInvolved: [],
      intentId: PEER_CAPABILITY.intentId,
      operation: "fetch",
      destinationOrigin: PEER_ORIGIN,
      url: PEER_ORIGIN + "/peer_net.network.json",
      method: "GET",
    };
    assert.deepEqual(controller.receipts, [hoconRefusal]);
    // Only the effect issued before the revocation is attributed.
    assert.deepEqual(controller.attributions.slice(attributionsBefore), [
      {
        url: manifestUrl,
        method: "GET",
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
        intentId: PEER_CAPABILITY.intentId,
        decision: "allow",
        reasonCode: "policy-allow",
      },
    ]);
    // The claim is released by the denied operation; the revoked snapshot survives unchanged.
    assert.deepEqual(controller.snapshot(), {
      revision: 1,
      policy: POLICY,
      revoked: [{ destinationOrigin: PEER_ORIGIN }],
      claims: [],
    });

    // A fresh mediation of the same destination is pre-denied at engine.resolveRemote.
    const second = await rejectionOf(engine.resolveRemote(PEER_FOLDER, [], undefined));
    assert.ok(second instanceof MediationRefusal);
    assert.equal(second.reasonCode, "mediation-capability-revoked");
    assert.equal(second.message, "mediation refused: mediation-capability-revoked (resolve-remote to http://localhost:8192)");
    // And the fetch catch-all denies a direct request for the same destination, with zero fetches.
    const direct = await rejectionOf(globalThis.fetch(PEER_ORIGIN + "/peer_net.network.json"));
    assert.ok(direct instanceof MediationRefusal);
    assert.equal(direct.reasonCode, "mediation-capability-revoked");
    assert.equal(direct.message, "mediation refused: mediation-capability-revoked (request to http://localhost:8192)");

    assert.equal(fixture.log.filter((entry) => entry.url.startsWith(PEER_ORIGIN)).length, 1);
    assert.equal(engine.registry.cache.size, 0);
    assert.equal(engine.top, topBefore);
    assert.deepEqual(controller.receipts, [
      hoconRefusal,
      {
        kind: "destination-refused",
        decision: "deny",
        reasonCode: "mediation-capability-revoked",
        labelsInvolved: [],
        intentId: PEER_CAPABILITY.intentId,
        operation: "read",
        destinationOrigin: PEER_ORIGIN,
      },
      {
        kind: "request-refused",
        decision: "deny",
        reasonCode: "mediation-capability-revoked",
        labelsInvolved: [],
        intentId: PEER_CAPABILITY.intentId,
        operation: "fetch",
        destinationOrigin: PEER_ORIGIN,
        url: PEER_ORIGIN + "/peer_net.network.json",
        method: "GET",
      },
    ]);
  } finally {
    controller?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-07 a state change between decision and effect denies rather than proceeds", async () => {
  const manifestUrl = PEER_ORIGIN + "/agent-manifest.json";
  const realFetch = globalThis.fetch;
  const openPeer = (controller) =>
    controller.open({
      destinationOrigin: PEER_ORIGIN,
      action: "resolve-remote",
      purpose: "compose",
      intentId: "intent-med-07-state",
    });

  // --- (a) the policy changes to a denying one between the decision and the effect ---
  {
    const fixture = createConcurrencyFixture();
    globalThis.fetch = fixture.loader;
    let controller = null;
    try {
      const installed = installOn(fixture, { destinations: [] });
      controller = installed.controller;
      const engine = installed.engine;

      const opened = openPeer(controller);
      assert.equal(opened.ok, true);
      assert.equal(opened.result.decision, "allow");
      assert.equal(opened.intent.decisionRevision, 0);
      assert.deepEqual(controller.snapshot().claims, []);

      const changed = controller.setPolicy(policyDenying([PEER_ORIGIN]));
      assert.equal(changed.revision, 1);

      const error = await rejectionOf(globalThis.fetch(manifestUrl));
      assert.ok(error instanceof MediationRefusal);
      assert.equal(error.reasonCode, "destination-not-permitted");
      assert.equal(error.message, "mediation refused: destination-not-permitted (request to http://localhost:8192)");
      // Zero fetches on denial and no stored state touched.
      assert.deepEqual(fixture.log, []);
      assert.deepEqual(fixture.urlsFor(PEER_ORIGIN), []);
      assert.deepEqual(controller.attributions, []);
      assert.equal(engine.top, null);
      assert.equal(engine.registry.cache.size, 0);
      assert.deepEqual(controller.receipts, [
        {
          kind: "request-refused",
          decision: "deny",
          reasonCode: "destination-not-permitted",
          labelsInvolved: [],
          intentId: "intent-med-07-state",
          operation: "fetch",
          destinationOrigin: PEER_ORIGIN,
          url: manifestUrl,
          method: "GET",
        },
      ]);
    } finally {
      controller?.uninstall();
      globalThis.fetch = realFetch;
    }
  }

  // --- (b) the policy changes to one that still allows: the decision is stale, so it denies ---
  {
    const fixture = createConcurrencyFixture();
    globalThis.fetch = fixture.loader;
    let controller = null;
    try {
      const installed = installOn(fixture, { destinations: [] });
      controller = installed.controller;
      const engine = installed.engine;

      const opened = openPeer(controller);
      assert.equal(opened.ok, true);
      controller.setPolicy(POLICY);

      const error = await rejectionOf(globalThis.fetch(manifestUrl));
      assert.ok(error instanceof MediationRefusal);
      assert.equal(error.reasonCode, "mediation-state-changed");
      assert.equal(error.message, "mediation refused: mediation-state-changed (request to http://localhost:8192)");
      assert.deepEqual(fixture.log, []);
      assert.deepEqual(controller.attributions, []);
      assert.equal(engine.registry.cache.size, 0);
      assert.deepEqual(controller.receipts, [
        {
          kind: "request-refused",
          decision: "deny",
          reasonCode: "mediation-state-changed",
          labelsInvolved: [],
          intentId: "intent-med-07-state",
          operation: "fetch",
          destinationOrigin: PEER_ORIGIN,
          url: manifestUrl,
          method: "GET",
        },
      ]);

      // A fresh decision over the current snapshot proceeds: the window is closed, not the door.
      const reopened = openPeer(controller);
      assert.equal(reopened.ok, true);
      assert.equal(reopened.intent.decisionRevision, 1);
      const response = await globalThis.fetch(manifestUrl);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).brand, "T-021 fixture partner");
      assert.deepEqual(controller.attributions, [
        {
          url: manifestUrl,
          method: "GET",
          operation: "read",
          destinationOrigin: PEER_ORIGIN,
          intentId: "intent-med-07-state",
          decision: "allow",
          reasonCode: "policy-allow",
        },
      ]);
    } finally {
      controller?.uninstall();
      globalThis.fetch = realFetch;
    }
  }

  // --- (c) a state change injected during the decision itself denies and is not clobbered ---
  {
    const fixture = createConcurrencyFixture();
    globalThis.fetch = fixture.loader;
    let controller = null;
    try {
      const deniedPolicy = policyDenying([PEER_ORIGIN]);
      let armed = false;
      let controllerRef = null;
      const hostile = { version: 1 };
      Object.defineProperty(hostile, "rules", {
        enumerable: true,
        get() {
          if (armed) {
            armed = false;
            controllerRef.setPolicy(deniedPolicy);
          }
          return POLICY.rules;
        },
      });

      const installed = installOn(fixture, { destinations: [], policy: hostile });
      controller = installed.controller;
      controllerRef = controller;
      const engine = installed.engine;

      const opened = openPeer(controller);
      assert.equal(opened.ok, true);
      assert.equal(opened.intent.decisionRevision, 0);

      // The policy getter replaces the state in the middle of the effect's re-evaluation: the
      // decision was taken over the old snapshot, so the effect is denied and the injected
      // state change survives (the claim commit does not clobber it).
      armed = true;
      const error = await rejectionOf(globalThis.fetch(manifestUrl));
      assert.ok(error instanceof MediationRefusal);
      assert.equal(error.reasonCode, "mediation-state-changed");
      assert.equal(error.message, "mediation refused: mediation-state-changed (request to http://localhost:8192)");
      assert.deepEqual(fixture.log, []);
      assert.deepEqual(controller.attributions, []);
      assert.equal(engine.registry.cache.size, 0);
      assert.deepEqual(controller.receipts, [
        {
          kind: "request-refused",
          decision: "deny",
          reasonCode: "mediation-state-changed",
          labelsInvolved: [],
          intentId: "intent-med-07-state",
          operation: "fetch",
          destinationOrigin: PEER_ORIGIN,
          url: manifestUrl,
          method: "GET",
        },
      ]);
      const after = controller.snapshot();
      assert.equal(after.revision, 1);
      assert.equal(after.policy, deniedPolicy);
      assert.deepEqual(after.claims, []);

      // The injected policy now governs: a fresh decision is refused by it.
      const refused = openPeer(controller);
      assert.equal(refused.ok, false);
      assert.equal(refused.receipt.reasonCode, "destination-not-permitted");
      assert.deepEqual(fixture.log, []);
    } finally {
      controller?.uninstall();
      globalThis.fetch = realFetch;
    }
  }
});
