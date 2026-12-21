// IT-PEER-01 — a cross-origin call without consent does not proceed (spec S4 / T-033;
// CON-07 plan.md:184; adapters/consent T-022, adapters/enforcement T-021). The harness serves
// the shipped Origin A manifest, network and `links.json`; the scripted front agent asks for
// the relocation peer and the visitor declines. Zero fetch reaches the partner, the refusal
// releases the remote budget (five sequential requests never trip the limit), and an unset
// consent hook refuses instead of allowing.
// Runner: node --test tests/integration/peer-01.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  FIELD_LABELS_A,
  LLM_URL,
  ORIGIN_A,
  ORIGIN_B,
  createPeerFixture,
} from "./helpers/peer-harness.mjs";
import { installEnforcement } from "../../adapters/enforcement/index.js";
import { installConsent } from "../../adapters/consent/index.js";
import { installDelegation } from "../../adapters/delegation/index.js";

const LLM_ORIGIN = new URL(LLM_URL).origin;
const DESTINATIONS = Object.freeze([
  Object.freeze({ destinationOrigin: ORIGIN_A, action: "resolve-top", purpose: "compose" }),
  Object.freeze({ destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" }),
]);

function linksSource(fixture) {
  return async (base, networkName) => {
    const doc = fixture.linksOf(base);
    return { version: 1, networks: { [networkName]: doc?.networks?.[networkName] ?? {} } };
  };
}

async function installLayer(engine, fixture, { onConsent } = {}) {
  const enforcement = installEnforcement(engine, {
    manifest: fixture.manifestOf(ORIGIN_A),
    intentId: "intent-peer-01",
    fieldLabels: FIELD_LABELS_A,
    destinations: DESTINATIONS,
  });
  const consent = installConsent(engine, onConsent === undefined ? {} : { onConsent });
  const delegation = installDelegation(engine, {
    links: linksSource(fixture),
    intentId: "intent-peer-01",
  });
  return { enforcement, consent, delegation };
}

test("IT-PEER-01 a declined cross-origin call never reaches the peer and releases the remote budget", async () => {
  const stepsA = [
    ...Array.from({ length: 5 }, (_, index) => ({
      tool: "relocation",
      arguments: { request: "Please quote a relocation visit " + index + "." },
    })),
    { final: true },
  ];
  const fixture = await createPeerFixture({ stepsA });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let layer = null;
  const shown = [];
  try {
    const engine = fixture.createEngine(ORIGIN_A);
    await engine.loadTop();
    layer = await installLayer(engine, fixture, {
      onConsent: async (info) => {
        shown.push(info);
        return "decline";
      },
    });

    const result = await engine.runTurn("Ask the relocation service five times.");

    // The model received the runtime's declined-tool text, five times over.
    assert.equal(
      result.text,
      "final: The user declined to contact agent-sovereignty-origin-b.pages.dev. Proceed without it and note that to the user.",
    );
    // The consent surface was asked every time, with the destination host and peer label.
    assert.equal(shown.length, 5, "each declined call reached the consent surface");
    for (const info of shown) {
      assert.equal(info.kind, "network");
      assert.equal(info.peerOrigin, "agent-sovereignty-origin-b.pages.dev");
      assert.equal(info.peerLabel, "relocation");
    }
    // Nothing was sent to the peer origin: no manifest, no network, no request.
    assert.deepEqual(fixture.urlsFor(ORIGIN_B), []);
    // Every decline released the budget: the hard limit was never reached and no call was skipped.
    assert.deepEqual(fixture.traceNotes(engine, "composition_limit"), []);
    assert.deepEqual(
      fixture.traceNotes(engine, "consent").map((event) => event.decision),
      ["declined", "declined", "declined", "declined", "declined"],
    );
    // A decline is never remembered as standing consent.
    assert.equal(engine.consent.size, 0);
    assert.deepEqual(
      layer.consent.records.map((record) => [record.peerOrigin, record.decision, record.reasonCode]),
      Array.from({ length: 5 }, () => ["agent-sovereignty-origin-b.pages.dev", "decline", "consent-declined"]),
    );
    // The refusal carries no request text or protected value.
    assert.equal(JSON.stringify(layer.consent.records).includes("Please quote"), false);
  } finally {
    layer?.delegation?.uninstall();
    layer?.consent?.uninstall();
    layer?.enforcement?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-PEER-01 an unset consent hook refuses the cross-origin call instead of allowing it", async () => {
  const fixture = await createPeerFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let layer = null;
  try {
    const engine = fixture.createEngine(ORIGIN_A);
    await engine.loadTop();
    layer = await installLayer(engine, fixture);

    const result = await engine.runTurn("Ask the relocation service.");

    assert.equal(
      result.text,
      "final: The user declined to contact agent-sovereignty-origin-b.pages.dev. Proceed without it and note that to the user.",
    );
    assert.deepEqual(fixture.urlsFor(ORIGIN_B), []);
    assert.deepEqual(layer.consent.records, [
      {
        kind: "consent",
        hook: "onConsent",
        decision: "decline",
        reasonCode: "consent-hook-unset",
        peerOrigin: "agent-sovereignty-origin-b.pages.dev",
      },
    ]);
    assert.deepEqual(
      fixture.traceNotes(engine, "consent").map((event) => event.decision),
      ["declined"],
    );
  } finally {
    layer?.delegation?.uninstall();
    layer?.consent?.uninstall();
    layer?.enforcement?.uninstall();
    globalThis.fetch = realFetch;
  }
});
