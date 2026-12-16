// UT-ACT-01 — the decision branch of the consent adapter's action confirmation and visitor
// hooks (spec S3 / T-022). Catalogue: UT-ACT-01 (plan.md:224, 348, 1974); SEC-12 (plan.md:224)
// "Destination and arguments are shown to the user before any write or irreversible action";
// MED-04 (plan.md:456) "a missing or throwing hook refuses"; contracts docs/contracts.md row
// `Consent hook` (INV-15 every `write` and `irreversible` action confirmed; INV-16 an unset or
// throwing hook refuses, overriding the runtime's falsy-return-allows default; INV-17 a decline
// releases the remote budget).
//
// Unit: the real `ActionRegistry` and `Engine` from the unmodified vendored runtime, with the
// adapter's hooks installed on the instance. No network, no dependency.
// Runner: node --test tests/unit/act-01.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import { ActionRegistry } from "../../vendor/runtime/actions.js";
import { Engine } from "../../vendor/runtime/engine.js";
import { CONSENT_REASON_CODES, installConsent } from "../../adapters/consent/index.js";

const SITE = "http://localhost:8191";
const CODES = CONSENT_REASON_CODES;

const INPUT_SCHEMA = Object.freeze({
  type: "object",
  properties: { note: { type: "string", minLength: 1 } },
  required: ["note"],
  additionalProperties: false,
});

/** An engine with three registered actions (write, irreversible, read) and recorded effects. */
function createEngine() {
  const engine = new Engine({ originUrl: SITE });
  const executed = [];
  const refs = {};
  for (const [name, effect] of [
    ["save_note", "write"],
    ["drop_all", "irreversible"],
    ["read_tag", "read"],
  ]) {
    refs[name] = engine.actions.register(
      { base: SITE, network: "site_net" },
      { name, description: `Fixture ${effect} action.`, effect, inputSchema: INPUT_SCHEMA },
      async (args) => {
        executed.push([name, args.note]);
        return { done: name };
      },
    );
  }
  return { engine, executed, refs };
}

function planFor(engine, ref, note) {
  return engine.actions.prepare({ kind: "action", action: ref, arguments: { note } });
}

test("CONSENT_REASON_CODES: frozen, present and distinct", () => {
  assert.ok(Object.isFrozen(CODES));
  const values = Object.values(CODES);
  assert.equal(new Set(values).size, values.length);
  for (const value of values) assert.equal(typeof value, "string");
  assert.equal(CODES.HOOK_UNSET, "consent-hook-unset");
  assert.equal(CODES.HOOK_THREW, "consent-hook-threw");
});

test("UT-ACT-01 a write is confirmed with destination and arguments before it executes", async () => {
  const { engine, executed, refs } = createEngine();
  const shown = [];
  const consent = installConsent(engine, {
    onActionConfirm: async (items) => {
      shown.push(items);
      return true;
    },
  });

  const receipts = await engine.actions.execute(planFor(engine, refs.save_note, "n1"), async () => true, "inv-1");

  // One effect, and the hook was shown the destination and the arguments first.
  assert.deepEqual(executed, [["save_note", "n1"]]);
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].status, "succeeded");
  assert.deepEqual(receipts[0].result, { done: "save_note" });
  assert.deepEqual(shown, [
    [
      {
        action: "save_note",
        description: "Fixture write action.",
        origin: SITE,
        destination: SITE,
        effect: "write",
        arguments: { note: "n1" },
      },
    ],
  ]);
  assert.deepEqual(consent.records, [
    {
      kind: "action-confirm",
      hook: "onActionConfirm",
      decision: "confirm",
      reasonCode: CODES.CONSENT_CONFIRMED,
      items: [{ action: "save_note", destination: SITE, effect: "write", argumentKeys: ["note"] }],
    },
  ]);
  // The record never carries the argument value.
  assert.equal(JSON.stringify(consent.records).includes("n1"), false);
  consent.uninstall();
  assert.equal(typeof engine.onActionConfirm, "function");
});

test("UT-ACT-01 a write without confirmation does not execute", async () => {
  // (a) the visitor declines
  {
    const { engine, executed, refs } = createEngine();
    const consent = installConsent(engine, { onActionConfirm: async () => false });
    const receipts = await engine.actions.execute(planFor(engine, refs.save_note, "n2"), async () => true, "inv-2");
    assert.equal(receipts, null);
    assert.deepEqual(executed, []);
    assert.deepEqual(consent.records, [
      {
        kind: "action-confirm",
        hook: "onActionConfirm",
        decision: "decline",
        reasonCode: CODES.CONSENT_DECLINED,
        items: [{ action: "save_note", destination: SITE, effect: "write", argumentKeys: ["note"] }],
      },
    ]);
    consent.uninstall();
  }

  // (b) the hook is unset: refuses rather than allowing
  {
    const { engine, executed, refs } = createEngine();
    engine.onActionConfirm = null;
    const consent = installConsent(engine);
    const receipts = await engine.actions.execute(planFor(engine, refs.save_note, "n3"), async () => true, "inv-3");
    assert.equal(receipts, null);
    assert.deepEqual(executed, []);
    assert.deepEqual(consent.records, [
      {
        kind: "action-confirm",
        hook: "onActionConfirm",
        decision: "decline",
        reasonCode: CODES.HOOK_UNSET,
        items: [{ action: "save_note", destination: SITE, effect: "write", argumentKeys: ["note"] }],
      },
    ]);
    consent.uninstall();
  }

  // (c) the hook throws: refuses
  {
    const { engine, executed, refs } = createEngine();
    const consent = installConsent(engine, {
      onActionConfirm: async () => {
        throw new Error("dialog crashed");
      },
    });
    const receipts = await engine.actions.execute(planFor(engine, refs.save_note, "n4"), async () => true, "inv-4");
    assert.equal(receipts, null);
    assert.deepEqual(executed, []);
    assert.deepEqual(consent.records, [
      {
        kind: "action-confirm",
        hook: "onActionConfirm",
        decision: "decline",
        reasonCode: CODES.HOOK_THREW,
        items: [{ action: "save_note", destination: SITE, effect: "write", argumentKeys: ["note"] }],
      },
    ]);
    consent.uninstall();
  }

  // (d) a non-boolean answer other than `true` is not a confirmation
  {
    const { engine, executed, refs } = createEngine();
    const consent = installConsent(engine, { onActionConfirm: async () => undefined });
    const receipts = await engine.actions.execute(planFor(engine, refs.save_note, "n5"), async () => true, "inv-5");
    assert.equal(receipts, null);
    assert.deepEqual(executed, []);
    assert.equal(consent.records[0].reasonCode, CODES.HOOK_MALFORMED);
    consent.uninstall();
  }
});

test("UT-ACT-01 an irreversible action is confirmed and an unconfirmed one does not execute", async () => {
  {
    const { engine, executed, refs } = createEngine();
    const shown = [];
    const consent = installConsent(engine, {
      onActionConfirm: async (items) => {
        shown.push(items);
        return true;
      },
    });
    const receipts = await engine.actions.execute(planFor(engine, refs.drop_all, "d1"), async () => true, "inv-6");
    assert.deepEqual(executed, [["drop_all", "d1"]]);
    assert.equal(receipts[0].status, "succeeded");
    assert.deepEqual(shown[0].map((item) => [item.action, item.destination, item.effect, item.arguments]), [
      ["drop_all", SITE, "irreversible", { note: "d1" }],
    ]);
    assert.deepEqual(consent.records, [
      {
        kind: "action-confirm",
        hook: "onActionConfirm",
        decision: "confirm",
        reasonCode: CODES.CONSENT_CONFIRMED,
        items: [{ action: "drop_all", destination: SITE, effect: "irreversible", argumentKeys: ["note"] }],
      },
    ]);
    consent.uninstall();
  }
  {
    const { engine, executed, refs } = createEngine();
    engine.onActionConfirm = null;
    const consent = installConsent(engine);
    const receipts = await engine.actions.execute(planFor(engine, refs.drop_all, "d2"), async () => true, "inv-7");
    assert.equal(receipts, null);
    assert.deepEqual(executed, []);
    assert.equal(consent.records[0].reasonCode, CODES.HOOK_UNSET);
    consent.uninstall();
  }
});

test("UT-ACT-01 a read action is not confirmed and an unknown effect is refused", async () => {
  const { engine, executed, refs } = createEngine();
  let asks = 0;
  const consent = installConsent(engine, {
    onActionConfirm: async () => {
      asks += 1;
      return true;
    },
  });

  // A read is not a write or an irreversible action: it runs without a confirmation card.
  const receipts = await engine.actions.execute(planFor(engine, refs.read_tag, "r1"), async () => true, "inv-8");
  assert.deepEqual(executed, [["read_tag", "r1"]]);
  assert.equal(receipts[0].status, "succeeded");
  assert.equal(asks, 0);
  assert.deepEqual(consent.records, []);

  // A malformed or unknown-effect confirmation request is refused, never allowed.
  assert.equal(await engine.onActionConfirm("not a plan"), false);
  assert.equal(
    await engine.onActionConfirm([{ action: "mystery", description: "?", origin: SITE, effect: "unknown", arguments: {} }]),
    false,
  );
  assert.equal(asks, 0);
  assert.deepEqual(consent.records, [
    { kind: "action-confirm", hook: "onActionConfirm", decision: "decline", reasonCode: CODES.MALFORMED_REQUEST, items: [] },
    {
      kind: "action-confirm",
      hook: "onActionConfirm",
      decision: "decline",
      reasonCode: CODES.UNKNOWN_EFFECT,
      items: [{ action: "mystery", destination: SITE, effect: "unknown", argumentKeys: [] }],
    },
  ]);
  consent.uninstall();
});

test("UT-ACT-01 an unset consent hook refuses instead of allowing (runtime default overridden)", async () => {
  const info = { kind: "network", peerLabel: "Partner", peerOrigin: "localhost:8192", requestText: "hello" };

  // Baseline: the runtime's own default allows an unset hook ([O3]).
  const baseline = new Engine({ originUrl: SITE });
  assert.equal(baseline.onConsent, null);
  assert.equal(await baseline.requestConsent({ ...info }), "allow");

  // Installed without a visitor hook: refuses, overriding the runtime default.
  const unset = new Engine({ originUrl: SITE });
  const unsetConsent = installConsent(unset);
  assert.equal(await unset.requestConsent({ ...info, peerOrigin: "localhost:8192" }), "decline");
  assert.equal(unset.consent.size, 0);
  assert.deepEqual(unsetConsent.records, [
    { kind: "consent", hook: "onConsent", decision: "decline", reasonCode: CODES.HOOK_UNSET, peerOrigin: "localhost:8192" },
  ]);
  unsetConsent.uninstall();

  // A delegate answer is normalised: only "allow"/"always"/true allow; every other answer —
  // including a falsy one the runtime would turn into "allow" — is the exact "decline" token
  // that makes the runtime release the remote budget (INV-17).
  const engine = new Engine({ originUrl: SITE });
  let answer = "allow";
  let crash = false;
  const consent = installConsent(engine, {
    onConsent: async () => {
      if (crash) throw new Error("dialog crashed");
      return answer;
    },
  });
  const cases = [
    ["allow", "allow", CODES.CONSENT_ALLOWED],
    [true, "allow", CODES.CONSENT_ALLOWED],
    ["always", "allow", CODES.CONSENT_REMEMBERED],
    ["decline", "decline", CODES.CONSENT_DECLINED],
    [false, "decline", CODES.CONSENT_DECLINED],
    [undefined, "decline", CODES.HOOK_MALFORMED],
    [null, "decline", CODES.HOOK_MALFORMED],
    ["", "decline", CODES.HOOK_MALFORMED],
    ["yes", "decline", CODES.HOOK_MALFORMED],
  ];
  for (let index = 0; index < cases.length; index += 1) {
    const [delegateAnswer, expected, reasonCode] = cases[index];
    answer = delegateAnswer;
    const peerOrigin = "peer-" + index + ".example";
    assert.equal(await engine.requestConsent({ ...info, peerOrigin }), expected, String(delegateAnswer));
    assert.equal(consent.records[consent.records.length - 1].reasonCode, reasonCode, String(delegateAnswer));
    assert.equal(consent.records[consent.records.length - 1].peerOrigin, peerOrigin);
  }
  assert.equal(engine.consent.get("peer-2.example"), "always");
  assert.equal(engine.consent.size, 1);

  crash = true;
  assert.equal(await engine.requestConsent({ ...info, peerOrigin: "peer-crash.example" }), "decline");
  assert.equal(consent.records[consent.records.length - 1].reasonCode, CODES.HOOK_THREW);

  // A malformed consent request (no destination) is refused before the hook is consulted.
  assert.equal(await engine.onConsent({ peerLabel: "Partner" }), "decline");
  assert.equal(consent.records[consent.records.length - 1].reasonCode, CODES.MALFORMED_REQUEST);
  consent.uninstall();
});

test("UT-ACT-01 an unset or throwing link hook refuses and an invalid target is never returned", async () => {
  const info = { reference: "flights", sourceNetwork: "site_net", sourceOrigin: SITE };

  // Unset: refuses (null) instead of throwing or allowing a link.
  {
    const engine = new Engine({ originUrl: SITE });
    const consent = installConsent(engine);
    assert.equal(await engine.onLinkRequired({ ...info }), null);
    assert.deepEqual(consent.records, [
      { kind: "link", hook: "onLinkRequired", decision: "declined", reasonCode: CODES.HOOK_UNSET, reference: "flights", destination: "" },
    ]);
    consent.uninstall();
  }

  // Set: the entered http(s) target is returned; a non-http(s) or non-string target is refused.
  {
    const engine = new Engine({ originUrl: SITE });
    let answer = "http://localhost:8192/peer_net";
    let crash = false;
    const consent = installConsent(engine, {
      onLinkRequired: async () => {
        if (crash) throw new Error("dialog crashed");
        return answer;
      },
    });
    assert.equal(await engine.onLinkRequired({ ...info }), "http://localhost:8192/peer_net");
    assert.deepEqual(consent.records[consent.records.length - 1], {
      kind: "link",
      hook: "onLinkRequired",
      decision: "linked",
      reasonCode: CODES.LINK_LINKED,
      reference: "flights",
      destination: "http://localhost:8192",
    });

    answer = "javascript:alert(1)";
    assert.equal(await engine.onLinkRequired({ ...info }), null);
    assert.equal(consent.records[consent.records.length - 1].reasonCode, CODES.LINK_INVALID_TARGET);

    answer = null;
    assert.equal(await engine.onLinkRequired({ ...info }), null);
    assert.equal(consent.records[consent.records.length - 1].reasonCode, CODES.LINK_DECLINED);

    answer = 42;
    assert.equal(await engine.onLinkRequired({ ...info }), null);
    assert.equal(consent.records[consent.records.length - 1].reasonCode, CODES.HOOK_MALFORMED);

    crash = true;
    assert.equal(await engine.onLinkRequired({ ...info }), null);
    assert.equal(consent.records[consent.records.length - 1].reasonCode, CODES.HOOK_THREW);
    consent.uninstall();
  }
});
