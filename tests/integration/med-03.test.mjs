// IT-MED-03 — the mediation probe P-3 turned into a test: a `write` action cannot execute
// without confirmation (spec S3 / T-022). Catalogue: IT-MED-03 (plan.md:1853, 1974); MED-04
// (plan.md:456); SEC-12 (plan.md:224) "Because `[RT]` only confirms `effect === "irreversible"
// && ctx.isTop` and `[RT SKILL §8]` records the gap, our `onActionConfirm` override confirms
// `write` and `irreversible`; a `write` action without confirmation does not execute".
// Contracts: docs/contracts.md row `Consent hook` (INV-15 set after `mountApp`; every `write`
// and `irreversible` action confirmed; INV-16 an unset or throwing hook refuses).
//
// Offline in Node against the vendored, unmodified runtime with an injected fetch loader; no
// network, no dependency.
// Runner: node --test tests/integration/med-03.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  FIELD_LABELS,
  SITE,
  SITE_DESTINATIONS,
  createConsentFixture,
  withSiteLocation,
} from "./helpers/consent-harness.mjs";
import { installEnforcement } from "../../adapters/enforcement/index.js";
import { installConsent } from "../../adapters/consent/index.js";

const NOTE_ACTION = Object.freeze({
  name: "save_note",
  description: "Save a note on the site.",
  effect: "write",
  inputSchema: {
    type: "object",
    properties: { note: { type: "string", minLength: 1 } },
    required: ["note"],
    additionalProperties: false,
  },
});

const SAVED_REF = SITE + "/site_net#save_note";

/** Install mediation, then the consent adapter on a mounted engine of a fresh fixture. */
function mountBoth(fixture, engine, consentOptions) {
  const enforcement = installEnforcement(engine, {
    manifest: fixture.manifest,
    intentId: "intent-med-03",
    fieldLabels: FIELD_LABELS,
    destinations: SITE_DESTINATIONS,
  });
  const consent = installConsent(engine, consentOptions);
  return { enforcement, consent };
}

test("IT-MED-03 a write action without confirmation does not execute", async () => {
  const writes = [];
  const actions = [
    {
      ...NOTE_ACTION,
      execute: async (args) => {
        writes.push(args.note);
        return { saved: args.note };
      },
    },
  ];
  const frontSteps = [{ tool: "website_save_note", arguments: { note: "first note" } }, { final: true }];

  // Baseline, no consent adapter: the documented runtime gap — a `write` action executes with
  // no confirmation asked at all.
  {
    const fixture = createConsentFixture({ actions, frontSteps });
    const realFetch = globalThis.fetch;
    const restoreLocation = withSiteLocation();
    globalThis.fetch = fixture.loader;
    try {
      const engine = fixture.createEngine();
      const result = await engine.runTurn("save the note");
      assert.deepEqual(writes, ["first note"]);
      assert.equal(result.text.includes('"status":"succeeded"'), true);
    } finally {
      globalThis.fetch = realFetch;
      restoreLocation();
    }
  }

  // With the consent adapter installed and the visitor declining, nothing executes.
  writes.length = 0;
  const fixture = createConsentFixture({ actions, frontSteps });
  const realFetch = globalThis.fetch;
  const restoreLocation = withSiteLocation();
  globalThis.fetch = fixture.loader;
  let enforcement = null;
  let consent = null;
  try {
    const engine = fixture.createEngine();
    ({ enforcement, consent } = mountBoth(fixture, engine, { onActionConfirm: async () => false }));

    const result = await engine.runTurn("save the note");

    // Zero effects: the action's execute was never called.
    assert.deepEqual(writes, []);
    // Exact output: the model received the cancelling receipt; nothing was submitted.
    assert.equal(
      result.text,
      'final: {"action":"' + SAVED_REF + '","status":"cancelled","message":"Customer declined; nothing was submitted."}',
    );
    // The confirmation request carried the destination and the arguments, and the sanitised
    // record holds the destination, the effect and the argument KEY name — never the value.
    assert.deepEqual(consent.records, [
      {
        kind: "action-confirm",
        hook: "onActionConfirm",
        decision: "decline",
        reasonCode: "consent-declined",
        items: [{ action: "save_note", destination: SITE, effect: "write", argumentKeys: ["note"] }],
      },
    ]);
    assert.equal(JSON.stringify(consent.records).includes("first note"), false);
    // The turn itself stayed mediated: every request it made is attributed to an intent.
    assert.ok(fixture.networkLog.length > 0);
    assert.deepEqual(
      fixture.networkLog.map((entry) => [entry.url, entry.method]),
      enforcement.attributions.map((entry) => [entry.url, entry.method]),
    );
  } finally {
    consent?.uninstall();
    enforcement?.uninstall();
    globalThis.fetch = realFetch;
    restoreLocation();
  }
});

test("IT-MED-03 / E2E-SCN-05 a confirmed write executes once with destination and arguments shown first", async () => {
  const writes = [];
  const actions = [
    {
      ...NOTE_ACTION,
      execute: async (args) => {
        writes.push(args.note);
        return { saved: args.note };
      },
    },
  ];
  const fixture = createConsentFixture({
    actions,
    frontSteps: [{ tool: "website_save_note", arguments: { note: "confirmed note" } }, { final: true }],
  });
  const realFetch = globalThis.fetch;
  const restoreLocation = withSiteLocation();
  globalThis.fetch = fixture.loader;
  let enforcement = null;
  let consent = null;
  const shown = [];
  try {
    const engine = fixture.createEngine();
    ({ enforcement, consent } = mountBoth(fixture, engine, {
      onActionConfirm: async (items) => {
        shown.push(items);
        return true;
      },
    }));

    const result = await engine.runTurn("save the note");

    // Confirmed exactly once, with the destination and the arguments presented to the hook.
    assert.deepEqual(shown, [
      [
        {
          action: "save_note",
          description: NOTE_ACTION.description,
          origin: SITE,
          destination: SITE,
          effect: "write",
          arguments: { note: "confirmed note" },
        },
      ],
    ]);
    assert.deepEqual(writes, ["confirmed note"]);
    assert.equal(result.text.includes('"status":"succeeded"'), true);
    assert.deepEqual(consent.records, [
      {
        kind: "action-confirm",
        hook: "onActionConfirm",
        decision: "confirm",
        reasonCode: "consent-confirmed",
        items: [{ action: "save_note", destination: SITE, effect: "write", argumentKeys: ["note"] }],
      },
    ]);
  } finally {
    consent?.uninstall();
    enforcement?.uninstall();
    globalThis.fetch = realFetch;
    restoreLocation();
  }
});
