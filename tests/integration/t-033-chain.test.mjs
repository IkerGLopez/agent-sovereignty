// T-033 chain rule — the fixed A→B→C path carries one real attenuation and verifies with the
// attenuated authorization at Origin C (spec S4 / T-033; S-b plan.md:1742; CRY-02/CRY-03/CRY-04;
// adapters/delegation T-023). The links are the shipped `links.json` documents, the policy is
// Origin C's published manifest, and the chain is verified through Origin C's hosted layer copy
// with its browser/Node biscuit-core loader bound to the published wasm. The onward flow beyond
// the attenuated authority is refused both by the token binding/permits and by Origin C's own
// policy (T-034's denied onward flow).
// Runner: node --test tests/integration/t-033-chain.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  ORIGIN_A,
  ORIGIN_B,
  ORIGIN_C,
  NETWORK_A,
  NETWORK_B,
  ROOT,
  loadScenarioArtifacts,
} from "./helpers/peer-harness.mjs";
import { instantiateBiscuit } from "../../scenario/origin-c/layer/core/attenuation/biscuit-core.js";
import { permittedSet, verifyChain } from "../../scenario/origin-c/layer/core/attenuation/index.js";
import * as glue from "../../node_modules/@biscuit-auth/biscuit-wasm/module/biscuit_bg.js";
import {
  attenuateFixedPathAuthorization,
  issueFixedPathAuthorization,
  resolveFixedPath,
} from "../../scenario/origin-c/fixed-path.js";
import { createTransportPeer } from "../../scenario/origin-c/peer.js";

const KID = "agent-sovereignty-2026-12-12345678";
const NOW = "2026-12-16T12:00:00Z";
const NBF = "2026-12-01T00:00:00Z";
const EXP = "2026-12-17T12:00:00Z";

const QUOTE_GRANT = Object.freeze({ origin: ORIGIN_C, action: "quote", purpose: "transport_quote" });
const ROUTE_GRANT = Object.freeze({ origin: ORIGIN_C, action: "route", purpose: "transport_route" });

let bound = null;
async function bindOriginCLayer() {
  if (bound) return bound;
  const wasm = await readFile(
    path.join(ROOT, "node_modules", "@biscuit-auth", "biscuit-wasm", "module", "biscuit_bg.wasm"),
  );
  bound = await instantiateBiscuit(glue, wasm);
  return bound;
}

test("T-033 chain: the real A→B→C path carries one attenuation and verifies at Origin C; the onward flow is denied", async () => {
  const biscuit = await bindOriginCLayer();
  const pair = new biscuit.KeyPair(biscuit.SignatureAlgorithm.Ed25519);
  const rootKey = Object.freeze({
    privateKey: pair.getPrivateKey().toString(),
    publicKey: pair.getPublicKey().toString(),
  });
  const artifacts = await loadScenarioArtifacts();

  // 1. links.json wiring: A's relocation ref is B; B's transport ref is C, on distinct origins.
  const fixedPath = resolveFixedPath({
    linksA: artifacts.origins[ORIGIN_A].links,
    linksB: artifacts.origins[ORIGIN_B].links,
    originA: ORIGIN_A,
    originB: ORIGIN_B,
    networkA: NETWORK_A,
    networkB: NETWORK_B,
  });
  assert.equal(fixedPath.ok, true, "the shipped links resolve the fixed path");
  assert.deepEqual(fixedPath.peerB, {
    identity: ORIGIN_B + "/" + NETWORK_B,
    origin: ORIGIN_B,
    network: NETWORK_B,
  });
  assert.deepEqual(fixedPath.peerC, {
    identity: ORIGIN_C + "/transport_company",
    origin: ORIGIN_C,
    network: "transport_company",
  });
  assert.notEqual(fixedPath.peerB.origin, fixedPath.peerC.origin, "the hop crosses distinct origins");

  // 2. A issues one authorization for C with two permits; B attenuates it exactly once, dropping
  //    the onward route permit (one real attenuation).
  const issued = issueFixedPathAuthorization(fixedPath, {
    issuerKey: rootKey.privateKey,
    kid: KID,
    action: "quote",
    purpose: "transport_quote",
    grants: [QUOTE_GRANT, ROUTE_GRANT],
    exp: EXP,
    nbf: NBF,
    jti: "jti-t033-chain-0001",
    requestDigest: "digest-t033-chain-0001",
    capabilityId: "cap-t033-chain-0001",
  });
  assert.equal(issued.ok, true, "Origin A issued the authorization");
  const before = permittedSet(issued.authorization, rootKey.publicKey);
  assert.equal(before.ok, true);
  assert.deepEqual(before.permits, [
    ORIGIN_C + "|quote|transport_quote",
    ORIGIN_C + "|route|transport_route",
  ]);

  const attenuated = attenuateFixedPathAuthorization(fixedPath, issued.authorization, {
    rootKey: rootKey.publicKey,
    narrowing: { grants: [QUOTE_GRANT] },
    action: "quote",
    purpose: "transport_quote",
  });
  assert.equal(attenuated.ok, true, "Origin B attenuated the authorization once");
  assert.equal(attenuated.hops, 1);
  assert.equal(attenuated.binding.origin, ORIGIN_C);
  const after = permittedSet(attenuated.authorization, rootKey.publicKey);
  assert.deepEqual(after.permits, [ORIGIN_C + "|quote|transport_quote"]);
  assert.equal(after.permits.length < before.permits.length, true, "the hop strictly narrowed");
  for (const permit of after.permits) assert.ok(before.permits.includes(permit), "no permit was added");
  const chain = verifyChain(attenuated.authorization, rootKey.publicKey);
  assert.equal(chain.ok, true);
  assert.equal(chain.claims.hops, 1, "exactly one attenuation hop");
  assert.equal(chain.claims.capabilityId, "cap-t033-chain-0001");

  // A second attenuation hop is refused: the fixed path carries one hop only.
  const second = attenuateFixedPathAuthorization(fixedPath, attenuated.authorization, {
    rootKey: rootKey.publicKey,
    narrowing: { grants: [QUOTE_GRANT] },
    action: "quote",
    purpose: "transport_quote",
  });
  assert.equal(second.ok, false);
  assert.equal(second.reasonCode, "hop-limit-exceeded");

  // 3. Origin C verifies the attenuated authorization through its hosted layer.
  const revocationList = {
    issuer: ORIGIN_A,
    kid: KID,
    serial: 1,
    issued_at: NOW,
    next_update: "2026-12-16T13:00:00Z",
    ttl: "PT1H",
    entries: [],
    signature: "fixture-list-signature",
  };
  const peer = createTransportPeer({
    manifest: artifacts.origins[ORIGIN_C].manifest,
    transport: artifacts.fixtures.transport,
    policyDeclarations: artifacts.fixtures.policyDeclarations,
    origin: ORIGIN_C,
    rootKey: rootKey.publicKey,
    now: NOW,
    revocationList,
    intentId: "intent-t033-chain",
  });
  assert.equal(peer.network, "transport_company");
  assert.equal(peer.recipient, ORIGIN_C + "/transport_company");

  const verified = peer.verifyIncoming(attenuated.authorization, {
    action: "quote",
    purpose: "transport_quote",
  });
  assert.equal(verified.ok, true, "Origin C verifies the attenuated chain");
  assert.equal(verified.decision, "allow");
  assert.equal(verified.hops, 1);
  assert.deepEqual(verified.binding, {
    origin: ORIGIN_C,
    action: "quote",
    purpose: "transport_quote",
  });
  assert.deepEqual(verified.permits, [ORIGIN_C + "|quote|transport_quote"]);

  // 4. The denied onward flow: the attenuated token cannot carry action route, and Origin C's
  //    published policy denies the internal field onward.
  const onwardToken = peer.verifyIncoming(attenuated.authorization, {
    action: "route",
    purpose: "transport_route",
  });
  assert.equal(onwardToken.ok, false);
  assert.equal(onwardToken.decision, "deny");
  assert.equal(onwardToken.reasonCode, "action-mismatch");
  assert.equal(onwardToken.permits, undefined, "a refused authorization grants nothing");

  const onwardInternal = peer.evaluateOnward({
    fieldId: "household_size",
    labels: ["internal"],
    destinationOrigin: ORIGIN_B,
  });
  assert.equal(onwardInternal.decision, "deny");
  assert.equal(onwardInternal.reasonCode, "default-deny");
  assert.deepEqual(onwardInternal.labelsInvolved, ["internal"]);
  const onwardPublic = peer.evaluateOnward({
    fieldId: "destination_city",
    labels: ["public"],
    destinationOrigin: ORIGIN_B,
  });
  assert.equal(onwardPublic.decision, "allow");
  assert.equal(onwardPublic.reasonCode, "policy-allow");
  // No field value from the declarations appears in the decisions.
  const serialised = JSON.stringify({ verified, onwardToken, onwardInternal, onwardPublic });
  assert.equal(serialised.includes("Testville"), false);
  assert.equal(serialised.includes("42000"), false);
});
