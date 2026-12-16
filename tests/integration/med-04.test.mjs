// IT-MED-04 — the mediation probe P-4 turned into a test: a declining consent hook refuses the
// contact and does not leak the remote budget, and a missing or throwing hook refuses instead
// of allowing (spec S3 / T-022). Catalogue: IT-MED-04 (plan.md:1853); MED-04 (plan.md:456) "A
// declining hook must not leak budget, and a missing hook must never mean allow"; `[O3]`
// `requestConsent` returns "allow" when `onConsent` is unset and `decision || "allow"` for any
// falsy return; `[O9]` `dispatchToolCall` consumes the remote budget before the card and calls
// `releaseRemoteBudget` on decline, so the hook's answer must be the exact "decline" token.
// Contracts: docs/contracts.md row `Consent hook` (INV-16 unset or throwing hook refuses;
// INV-17 a decline releases the remote budget).
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader; no
// network, no dependency.
// Runner: node --test tests/integration/med-04.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  FIELD_LABELS,
  PEER_ORIGIN,
  SITE_DESTINATIONS,
  createConsentFixture,
} from "./helpers/consent-harness.mjs";
import { installEnforcement } from "../../adapters/enforcement/index.js";
import { installConsent } from "../../adapters/consent/index.js";

const DECLINED_TEXT =
  "final: The user declined to contact localhost:8192. Proceed without it and note that to the user.";

function installMediation(fixture, engine, intentId) {
  return installEnforcement(engine, {
    manifest: fixture.manifest,
    intentId,
    fieldLabels: FIELD_LABELS,
    destinations: SITE_DESTINATIONS,
  });
}

test("IT-MED-04 a decline refuses the peer contact and releases the remote budget", async () => {
  // Five sequential partner calls in one turn: the runtime's own limits are 4 remote calls and
  // 1 call per peer, so the fifth card can only be asked if every decline gave its place back.
  const frontSteps = [
    ...Array.from({ length: 5 }, (_, index) => ({ tool: "peer_net", arguments: { request: "question " + index } })),
    { final: true },
  ];
  const fixture = createConsentFixture({ frontSteps });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let enforcement = null;
  let consent = null;
  const shown = [];
  try {
    const engine = fixture.createEngine();
    enforcement = installMediation(fixture, engine, "intent-med-04");
    consent = installConsent(engine, {
      onConsent: async (info) => {
        shown.push(info);
        return "decline";
      },
    });

    const result = await engine.runTurn("ask the partner five times");

    // Exact output: every call was refused, the last refusal reached the model.
    assert.equal(result.text, DECLINED_TEXT);
    // The visitor saw all five cards, each with the destination and the request text.
    assert.deepEqual(
      shown.map((info) => [info.kind, info.peerOrigin, info.peerLabel, info.requestText]),
      [
        ["network", "localhost:8192", "peer_net", "question 0"],
        ["network", "localhost:8192", "peer_net", "question 1"],
        ["network", "localhost:8192", "peer_net", "question 2"],
        ["network", "localhost:8192", "peer_net", "question 3"],
        ["network", "localhost:8192", "peer_net", "question 4"],
      ],
    );
    // The budget was released each time: no composition limit was ever reached, and no contact
    // with the partner origin happened.
    assert.deepEqual(fixture.traceNotes(engine, "composition_limit"), []);
    assert.deepEqual(
      fixture.traceNotes(engine, "consent").map((event) => event.decision),
      ["declined", "declined", "declined", "declined", "declined"],
    );
    assert.deepEqual(fixture.urlsFor(PEER_ORIGIN), []);
    // A decline is never remembered as "always".
    assert.equal(engine.consent.size, 0);
    // One sanitised record per card: the destination and the decision, never the request text.
    assert.deepEqual(consent.records, [
      { kind: "consent", hook: "onConsent", decision: "decline", reasonCode: "consent-declined", peerOrigin: "localhost:8192" },
      { kind: "consent", hook: "onConsent", decision: "decline", reasonCode: "consent-declined", peerOrigin: "localhost:8192" },
      { kind: "consent", hook: "onConsent", decision: "decline", reasonCode: "consent-declined", peerOrigin: "localhost:8192" },
      { kind: "consent", hook: "onConsent", decision: "decline", reasonCode: "consent-declined", peerOrigin: "localhost:8192" },
      { kind: "consent", hook: "onConsent", decision: "decline", reasonCode: "consent-declined", peerOrigin: "localhost:8192" },
    ]);
    assert.equal(JSON.stringify(consent.records).includes("question"), false);
    // The turn stayed fully mediated.
    assert.ok(fixture.networkLog.length > 0);
    assert.deepEqual(
      fixture.networkLog.map((entry) => [entry.url, entry.method]),
      enforcement.attributions.map((entry) => [entry.url, entry.method]),
    );
  } finally {
    consent?.uninstall();
    enforcement?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-04 an unset onConsent hook refuses instead of allowing", async () => {
  const frontSteps = [{ tool: "peer_net", arguments: { request: "hello peer" } }, { final: true }];

  // Baseline, no consent adapter: the runtime default (`[O3]`) ALLOWS an unset hook and the
  // partner is contacted — the reason the adapter installs its own hook.
  {
    const fixture = createConsentFixture({ frontSteps });
    const realFetch = globalThis.fetch;
    globalThis.fetch = fixture.loader;
    let enforcement = null;
    try {
      const engine = fixture.createEngine({ mountHooks: false });
      enforcement = installMediation(fixture, engine, "intent-med-04-baseline");
      const result = await engine.runTurn("ask the partner");
      assert.equal(result.text.includes("peer answer ok"), true);
      assert.equal(fixture.urlsFor(PEER_ORIGIN).length > 0, true);
    } finally {
      enforcement?.uninstall();
      globalThis.fetch = realFetch;
    }
  }

  // With the consent adapter installed on a headless engine (no visitor hook), the same turn
  // is refused: zero fetches to the partner, exact declined output.
  const fixture = createConsentFixture({ frontSteps });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let enforcement = null;
  let consent = null;
  try {
    const engine = fixture.createEngine({ mountHooks: false });
    enforcement = installMediation(fixture, engine, "intent-med-04-unset");
    consent = installConsent(engine);

    const result = await engine.runTurn("ask the partner");

    assert.equal(result.text, DECLINED_TEXT);
    assert.deepEqual(fixture.urlsFor(PEER_ORIGIN), []);
    assert.deepEqual(fixture.traceNotes(engine, "composition_limit"), []);
    assert.deepEqual(
      fixture.traceNotes(engine, "consent").map((event) => event.decision),
      ["declined"],
    );
    assert.deepEqual(consent.records, [
      { kind: "consent", hook: "onConsent", decision: "decline", reasonCode: "consent-hook-unset", peerOrigin: "localhost:8192" },
    ]);
  } finally {
    consent?.uninstall();
    enforcement?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-MED-04 a throwing or falsy onConsent answer refuses with the same decline", async () => {
  const frontSteps = [{ tool: "peer_net", arguments: { request: "hello peer" } }, { final: true }];

  for (const [label, answer, reasonCode] of [
    ["throwing", async () => {
      throw new Error("dialog crashed");
    }, "consent-hook-threw"],
    ["falsy", async () => undefined, "consent-hook-malformed"],
  ]) {
    const fixture = createConsentFixture({ frontSteps });
    const realFetch = globalThis.fetch;
    globalThis.fetch = fixture.loader;
    let enforcement = null;
    let consent = null;
    try {
      const engine = fixture.createEngine();
      enforcement = installMediation(fixture, engine, `intent-med-04-${label}`);
      consent = installConsent(engine, { onConsent: answer });

      const result = await engine.runTurn("ask the partner");

      assert.equal(result.text, DECLINED_TEXT, label);
      assert.deepEqual(fixture.urlsFor(PEER_ORIGIN), [], label);
      // The refusal is the exact "decline" token, so the runtime released the budget.
      assert.deepEqual(fixture.traceNotes(engine, "composition_limit"), [], label);
      assert.deepEqual(consent.records, [
        { kind: "consent", hook: "onConsent", decision: "decline", reasonCode, peerOrigin: "localhost:8192" },
      ], label);
    } finally {
      consent?.uninstall();
      enforcement?.uninstall();
      globalThis.fetch = realFetch;
    }
  }
});
