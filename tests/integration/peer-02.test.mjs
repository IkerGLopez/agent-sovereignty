// IT-PEER-02 — a denied origin is refused (spec S4 / T-033; CON-07 plan.md:184). The harness
// serves the shipped Origin A/B/C manifests and links from disk. An origin outside the closed
// `allowed_peers` list is refused before any fetch; an origin named in `peer_policy.deny_origins`
// is refused even when the policy mode is open; the leaf Origin C (no allowed peers) refuses an
// outbound call fail-closed.
// Runner: node --test tests/integration/peer-02.test.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  FIELD_LABELS_A,
  LLM_URL,
  ORIGIN_A,
  ORIGIN_B,
  ORIGIN_C,
  NETWORK_B,
  NETWORK_C,
  createPeerFixture,
  rejectionOf,
} from "./helpers/peer-harness.mjs";
import { installEnforcement } from "../../adapters/enforcement/index.js";
import { installConsent } from "../../adapters/consent/index.js";
import { installDelegation } from "../../adapters/delegation/index.js";
import { installPeerPolicy } from "../../scenario/origin-a/peer-policy.js";
import { manifestAllowsPeer } from "../../vendor/runtime/engine.js";

const LLM_ORIGIN = new URL(LLM_URL).origin;
const DENIED_ORIGIN = "http://localhost:8099";
const ORIGIN_B_HOST = new URL(ORIGIN_B).host;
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

async function runWithDeclineOff(fixture, engine) {
  const enforcement = installEnforcement(engine, {
    manifest: fixture.manifestOf(ORIGIN_A),
    intentId: "intent-peer-02",
    fieldLabels: FIELD_LABELS_A,
    destinations: DESTINATIONS,
  });
  const consent = installConsent(engine, { onConsent: async () => "allow" });
  const delegation = installDelegation(engine, {
    links: linksSource(fixture),
    intentId: "intent-peer-02",
  });
  const peerPolicy = installPeerPolicy(engine, { manifest: fixture.manifestOf(ORIGIN_A) });
  return { enforcement, consent, delegation, peerPolicy };
}

test("IT-PEER-02 an origin outside the manifest's allowed_peers is refused with zero fetches", async () => {
  const base = await createPeerFixture();
  const linksA = {
    version: 1,
    networks: {
      sovereign_wallet: {
        relocation: "http://localhost:8099/relocation_service",
        transport: "http://localhost:8083/transport_company",
      },
    },
  };
  const fixture = await createPeerFixture({
    artifacts: base.artifacts,
    linksOverrides: { [ORIGIN_A]: linksA },
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let layer = null;
  try {
    const engine = fixture.createEngine(ORIGIN_A);
    await engine.loadTop();
    layer = await runWithDeclineOff(fixture, engine);

    const result = await engine.runTurn("Ask the unlisted peer.");

    assert.match(
      result.text,
      /Error from tool 'relocation': Policy: localhost:8099 is not in sovereign_wallet's allowed_peers; refusing to contact it\./,
    );
    assert.deepEqual(fixture.urlsFor(DENIED_ORIGIN), [], "the denied origin produced zero fetches");
    assert.equal(
      fixture.networkLog.some((entry) => entry.url.startsWith(ORIGIN_B)),
      false,
      "the denied origin replaced the declared peer; no other peer was contacted",
    );
    // The manifest floor and the enforcement layer agree: the origin is not allowed.
    assert.equal(manifestAllowsPeer(DENIED_ORIGIN, fixture.manifestOf(ORIGIN_A)), false);
  } finally {
    layer?.peerPolicy?.uninstall();
    layer?.delegation?.uninstall();
    layer?.consent?.uninstall();
    layer?.enforcement?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-PEER-02 an origin named in peer_policy.deny_origins is refused even in open mode", async () => {
  const base = await createPeerFixture();
  const openDenyB = {
    ...base.artifacts.origins[ORIGIN_A].manifest,
    peer_policy: { mode: "open", deny_origins: [ORIGIN_B], note: "deny list fixture" },
  };
  const fixture = await createPeerFixture({
    artifacts: base.artifacts,
    manifestOverrides: { [ORIGIN_A]: openDenyB },
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  let layer = null;
  try {
    const manifest = fixture.manifestOf(ORIGIN_A);
    assert.equal(manifestAllowsPeer(ORIGIN_B, manifest), false);
    assert.equal(manifestAllowsPeer(ORIGIN_C, manifest), true, "open mode allows origins not denied");

    const engine = fixture.createEngine(ORIGIN_A);
    await engine.loadTop();
    layer = await runWithDeclineOff(fixture, engine);

    const result = await engine.runTurn("Ask the denied peer.");

    assert.match(
      result.text,
      new RegExp(`Error from tool 'relocation': Policy: ${ORIGIN_B_HOST.replace(/\./g, "\\.")} is not in sovereign_wallet's allowed_peers; refusing to contact it\\.`),
    );
    assert.deepEqual(fixture.urlsFor(ORIGIN_B), [], "the denied origin produced zero fetches");
  } finally {
    layer?.peerPolicy?.uninstall();
    layer?.delegation?.uninstall();
    layer?.consent?.uninstall();
    layer?.enforcement?.uninstall();
    globalThis.fetch = realFetch;
  }
});

test("IT-PEER-02 the leaf Origin C allows no peer and refuses an outbound call fail-closed", async () => {
  const fixture = await createPeerFixture();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fixture.loader;
  try {
    const manifestC = fixture.manifestOf(ORIGIN_C);
    assert.deepEqual(manifestC.allowed_peers, [], "Origin C declares no allowed peer");
    assert.equal(manifestAllowsPeer(ORIGIN_B, manifestC), false);

    const engine = fixture.createEngine(ORIGIN_C);
    await engine.loadTop();
    const target = `${ORIGIN_B}/${NETWORK_B}`;
    const error = await rejectionOf(engine.resolveRemote(target, [], undefined));

    assert.ok(error instanceof Error, "resolveRemote refuses the denied origin");
    assert.match(
      error.message,
      new RegExp(
        `Policy: ${ORIGIN_B_HOST.replace(/\./g, "\\.")} is not in ${NETWORK_C}'s allowed_peers; refusing to contact it\\.`,
      ),
    );
    assert.deepEqual(fixture.urlsFor(ORIGIN_B), [], "Origin B was never contacted");
  } finally {
    globalThis.fetch = realFetch;
  }
});
