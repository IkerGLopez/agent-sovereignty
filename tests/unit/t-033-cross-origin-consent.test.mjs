// Unit tests for the T-033 cross-origin consent boundary controller on Origin A (spec S4 / S2;
// E2E-SCN-04 plan.md:1835; MED-04; INV-17 decline releases the remote budget).
// Runner: node --test tests/unit/t-033-cross-origin-consent.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildConsentBoundaryPlan,
  createBoundaryComposition,
  runConsentBoundary,
} from "../../scenario/origin-a/cross-origin-consent.js";
import { buildTurnPlan } from "../../scenario/origin-a/turn-model.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const FIXTURE_DIR = path.join(ROOT, "scenario", "fixtures");

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

async function boundaryPlan() {
  const [wallet, relocation, policyDeclarations, manifest] = await Promise.all([
    readJson(path.join(FIXTURE_DIR, "origin-a-wallet.json")),
    readJson(path.join(FIXTURE_DIR, "origin-b-relocation.json")),
    readJson(path.join(FIXTURE_DIR, "policy-declarations.json")),
    readJson(path.join(FIXTURE_DIR, "manifest.json")),
  ]);
  const plan = buildTurnPlan({
    wallet,
    relocation,
    policyDeclarations,
    origin: "https://agent-sovereignty-origin-a.pages.dev",
    peerOrigin: "https://agent-sovereignty-origin-b.pages.dev",
    labelOrder: manifest.labelVocabulary,
  });
  return buildConsentBoundaryPlan(plan);
}

test("the cross-origin consent boundary plan carries the destination, field names and labels, never a value", async () => {
  const hops = await boundaryPlan();
  assert.ok(Array.isArray(hops) && hops.length >= 2, "the boundary has the cross-origin share hops");
  assert.deepEqual(
    hops.map((hop) => hop.id),
    ["share:internal", "share:public", "share:pii"],
    "consent-requiring share hops come first, then the other share hops of the turn",
  );
  const internal = hops[0];
  assert.equal(internal.destinationOrigin, "https://agent-sovereignty-origin-b.pages.dev");
  assert.deepEqual([...internal.fields], ["move_date", "household_size"]);
  assert.deepEqual([...internal.labels], ["internal"]);
  const serialised = JSON.stringify(hops);
  for (const protectedValue of ["2027-03-15", "Synth Person 0001", "42000", "+1-555-0100"]) {
    assert.equal(serialised.includes(protectedValue), false, "the boundary plan carries no protected value");
  }
});

test("a declined boundary stops the turn, sends nothing and releases the remote budget", async () => {
  const hops = await boundaryPlan();
  const composition = createBoundaryComposition();
  const events = [];
  const sent = [];
  const asked = [];

  const result = await runConsentBoundary({
    hops: hops.slice(0, 2),
    composition,
    requestConsent: async (info) => {
      asked.push(info);
      return "decline";
    },
    send: async (hop) => {
      sent.push(hop.id);
      return true;
    },
    onEvent: (event, detail) => events.push([event, detail?.hopId ?? ""]),
  });

  assert.equal(result.state, "refused");
  assert.equal(sent.length, 0, "nothing was sent after the refusal");
  assert.equal(asked.length, 1, "the turn stopped at the declined hop; the next hop was never asked");
  assert.equal(asked[0].kind, "network");
  assert.equal(asked[0].peerOrigin, "agent-sovereignty-origin-b.pages.dev");
  assert.equal(composition.remoteCalls, 0, "the decline released the remote call budget");
  assert.equal(composition.peerCalls.size, 0, "the decline released the per-peer budget");
  assert.equal(result.sentCount, 0);
  assert.equal(result.budgetReleased, true);
  assert.deepEqual(result.records, [
    {
      hopId: "share:internal",
      destination: "https://agent-sovereignty-origin-b.pages.dev",
      peerOrigin: "agent-sovereignty-origin-b.pages.dev",
      fields: "move_date, household_size",
      labels: "internal",
      answer: "decline",
      sent: false,
      budgetReleased: true,
    },
  ]);
  const names = events.map(([name]) => name);
  assert.ok(names.includes("consent-requested"));
  assert.ok(names.includes("consent-declined"));
  assert.ok(names.includes("budget-released"));
  assert.ok(names.includes("turn-stopped"));
  assert.equal(names.includes("send"), false);
  // No protected value in the result or the records.
  const serialised = JSON.stringify({ result, events });
  assert.equal(serialised.includes("2027-03-15"), false);
  assert.equal(serialised.includes("Synth Person 0001"), false);
});

test("an allowed boundary shows consent before sending and keeps the budget charge", async () => {
  const hops = await boundaryPlan();
  const composition = createBoundaryComposition();
  const events = [];
  const sent = [];

  const result = await runConsentBoundary({
    hops: [hops[0]],
    composition,
    requestConsent: async (info) => {
      events.push("consent-requested");
      assert.equal(info.peerOrigin, "agent-sovereignty-origin-b.pages.dev");
      return "allow";
    },
    send: async (hop) => {
      events.push("send");
      sent.push(hop.id);
      return true;
    },
    onEvent: (event) => events.push(event),
  });

  assert.equal(result.state, "complete");
  assert.deepEqual(sent, ["share:internal"], "the hop was sent only after consent was granted");
  assert.ok(events.indexOf("consent-requested") < events.indexOf("send"), "consent precedes the send");
  assert.equal(composition.remoteCalls, 1, "an allowed call keeps its budget charge");
  assert.equal(result.sentCount, 1);
  assert.equal(result.records[0].answer, "allow");
  assert.equal(result.records[0].sent, true);
  assert.equal(result.records[0].budgetReleased, false);
});
