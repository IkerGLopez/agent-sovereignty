// scenario/origin-a/chain-flow.js — the recorded three-origin end-to-end turn of Origin A
// (spec S7 / plan T-034; E2E-SCN-01 plan.md:1832; S-r plan.md:1758; NFR-01 plan.md:236;
// NFR-09 plan.md:244; constitution.md §3 hardcoded budgets).
//
// One turn:
//   1. Origin A mediates its declared wallet read/share hops (the existing single-turn plan).
//   2. The publisher-funded inference router is wired with a page-load session token and the
//      deterministic scripted path (the proxy refuses fail-closed `budget-unavailable` while
//      the D1 binding is not bound; no provider key exists in the browser).
//   3. The runtime runs the real three-origin turn A→B→C: A calls the relocation peer (B), B
//      calls the transport peer (C), one remote call per peer inside the hardcoded budgets
//      (<=4 remote calls, <=1 per peer, <=24 agent calls, <=90 s, depth 5, concurrency 4).
//   4. A real transitive delegation chain is minted at A, attenuated exactly once at B (the
//      route grant is narrowed away; the permitted set strictly shrinks) and verified at C.
//   5. The onward flow beyond the attenuated authority is refused: the attenuated token does
//      not carry the route action, and C's published policy denies the internal field; each
//      refusal is receipted by the adapters/core and signed into the inspector chain.
//
// The layer adds no remote call (policy evaluation and receipt signing are local). No field
// value enters a decision record, receipt or rendered view (INV-13, §2.VI).

import { buildTurnPlan, turnView } from "./turn-model.js";
import { mediateTurnPlan } from "./mediate-turn.js";
import { issue } from "./layer/core/receipts/index.js";
import { permittedSet } from "./layer/core/attenuation/index.js";
import { instantiateBiscuit } from "./layer/core/attenuation/biscuit-core.js";
import { loadPolicyFromManifest } from "./layer/adapters/policy-source/index.js";
import { mediate } from "./layer/core/policy/index.js";
import { createPublisherInferenceClient, resolvePublisherRouter } from "./inference-client.js";
import { scriptedSseResponse } from "./scripted-model.js";

/** The hardcoded per-turn budgets of the reference runtime (constitution §3, NFR-01). */
export const TURN_BUDGETS = Object.freeze({
  maxRemoteCalls: 4,
  maxCallsPerPeer: 1,
  maxAgentCalls: 24,
  deadlineMs: 90000,
  maxDepth: 5,
  maxConcurrency: 4,
  fixedAttenuationHops: 1,
});

/** The attributable intent of the recorded three-origin turn. */
export const CHAIN_TURN_ID = Object.freeze("intent-t034-relocation-chain");

const TURN_PROMPT = "Please quote a relocation visit.";
const KID = "agent-sovereignty-2026-12-12345678";

let bindingPromise = null;

/** Load the published Biscuit wasm through the page's one hosted copy (one instance per page). */
function loadBiscuitBinding() {
  if (bindingPromise === null) {
    bindingPromise = (async () => {
      const glue = await import("./biscuit/biscuit_bg.js");
      const response = await fetch(new URL("./biscuit/biscuit_bg.wasm", import.meta.url));
      if (!response.ok) throw new Error("the hosted Biscuit wasm could not be loaded: " + response.status);
      const bytes = await response.arrayBuffer();
      return instantiateBiscuit(glue, bytes);
    })().catch((error) => {
      bindingPromise = null;
      throw error;
    });
  }
  return bindingPromise;
}

function chainHop(input) {
  const labels = Object.freeze(Array.isArray(input.labels) ? [...input.labels] : []);
  const fields = Object.freeze(Array.isArray(input.fields) ? [...input.fields] : []);
  return Object.freeze({
    id: input.id,
    kind: input.kind || "chain",
    title: input.title,
    from: input.from,
    to: input.to,
    destinationOrigin: input.destinationOrigin,
    operation: input.operation,
    action: input.action,
    purpose: input.purpose,
    labels,
    fields,
    intentId: input.intentId,
    payloadRef: input.payloadRef,
  });
}

function resultOf(decision, reasonCode, labelsInvolved, intentId) {
  return Object.freeze({
    decision,
    reasonCode,
    labelsInvolved: Object.freeze(Array.isArray(labelsInvolved) ? [...labelsInvolved] : []),
    intentId,
  });
}

function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return String(origin || "");
  }
}

/**
 * Run the recorded three-origin turn (E2E-SCN-01) and return the inspector view plus the
 * observed budget and chain facts. Throws with a `reasonCode` when the turn cannot be recorded;
 * the page turns that into a refusal receipt state.
 */
export async function runChainTurn({ engine, layer, declarations, origin, fetchHost = globalThis } = {}) {
  if (!engine || !layer || !declarations) throw new Error("chain flow needs the booted engine and layer");
  const {
    wallet,
    relocation,
    policyDeclarations,
    fixtureManifest,
    links,
    siteManifest,
  } = declarations;
  const peerResolved = layer.resolvePeerIdentity(links, {
    sourceOrigin: origin,
    network: wallet.network,
    reference: "relocation",
  });
  if (!peerResolved || peerResolved.ok !== true) {
    const error = new Error("relocation peer could not be resolved");
    error.reasonCode = peerResolved ? peerResolved.reasonCode : "link-unresolvable";
    throw error;
  }
  const peerB = peerResolved.peer;
  const session = layer.keyLifecycle.session;

  // 1. Origin A's declared wallet read/share hops (the existing single-turn inspector flow).
  const plan = buildTurnPlan({
    wallet,
    relocation,
    policyDeclarations,
    origin,
    peerOrigin: peerB.origin,
    labelOrder: fixtureManifest.labelVocabulary,
  });
  const local = await mediateTurnPlan({ engine, layer, plan, session });
  const decisions = [...local.decisions];
  let previous = local.previous;

  async function pushDecision(hop, result, consent = null) {
    const receipt = await issue(result, session.privateKey, { previous, now: Date.now() });
    if (receipt.signedReceipt) previous = receipt.signedReceipt;
    decisions.push({ hop, result, consent, receipt });
  }

  // 2. Publisher-funded inference wiring: page-load session token, no API key, scripted path.
  const router = resolvePublisherRouter(siteManifest);
  if (!router) {
    const error = new Error("the manifest declares no publisher-funded inference router");
    error.reasonCode = "publisher-router-missing";
    throw error;
  }
  const inferenceOpened = layer.failClosed.open({
    operation: "read",
    destinationOrigin: router.origin,
    action: "infer",
    purpose: "compose",
    labels: [],
    intentId: CHAIN_TURN_ID + ":infer",
    payloadRef: "ref:infer",
  });
  if (!inferenceOpened || !inferenceOpened.result || inferenceOpened.result.decision !== "allow") {
    const error = new Error("the publisher-funded inference destination was refused");
    error.reasonCode = "inference-destination-refused";
    throw error;
  }
  const inferenceClient = createPublisherInferenceClient({
    manifest: siteManifest,
    fetchImpl: (input, init) => fetchHost.fetch(input, init),
    scriptedModel: scriptedSseResponse,
  });
  await inferenceClient.start();
  const innerFetch = fetchHost.fetch;
  fetchHost.fetch = inferenceClient.decorateFetch(innerFetch);

  // 3. The real three-origin runtime turn.
  const startedAt = Date.now();
  let turnResult;
  try {
    turnResult = await engine.runTurn(TURN_PROMPT);
  } finally {
    fetchHost.fetch = innerFetch;
  }
  const turnMs = Math.max(0, Date.now() - startedAt);

  // 4. Observed budget counters from the runtime trace.
  const traceEvents = engine.trace && Array.isArray(engine.trace.events) ? engine.trace.events : [];
  const remoteCallStarts = traceEvents.filter((event) => event.phase === "start" && event.kind === "remote_call");
  const agentCallStarts = traceEvents.filter((event) => event.phase === "start" && event.kind === "agent");
  const callCountByHost = new Map();
  for (const event of remoteCallStarts) {
    const host = typeof event.peerOrigin === "string" ? event.peerOrigin : "";
    callCountByHost.set(host, (callCountByHost.get(host) || 0) + 1);
  }
  const peerCResolved = (Array.isArray(layer.delegation.peers) ? layer.delegation.peers : []).find(
    (entry) => entry && entry.sourceOrigin === peerB.origin && entry.reference === "transport",
  );
  const peerC =
    peerCResolved !== undefined
      ? Object.freeze({
          identity: peerCResolved.identity,
          origin: peerCResolved.origin,
          network: peerCResolved.network,
        })
      : null;
  if (!peerC) {
    const error = new Error("the transport peer identity was not resolved from Origin B's links");
    error.reasonCode = "chain-peer-missing";
    throw error;
  }
  const perPeerCounts = [peerB, peerC].map((peer) => callCountByHost.get(hostOf(peer.origin)) ?? 0);
  const remoteCalls = remoteCallStarts.length;
  const agentCalls = agentCallStarts.length;
  const budgetOk =
    remoteCalls <= TURN_BUDGETS.maxRemoteCalls &&
    perPeerCounts.every((count) => count <= TURN_BUDGETS.maxCallsPerPeer) &&
    agentCalls <= TURN_BUDGETS.maxAgentCalls &&
    turnMs <= TURN_BUDGETS.deadlineMs;

  // 5. Real transitive delegation chain A→B→C with one actual attenuation and a denied onward
  //    flow. The Biscuit wasm is hosted by Origin A itself (same-origin asset read is mediated).
  const wasmRead = layer.failClosed.open({
    operation: "read",
    destinationOrigin: origin,
    action: "load",
    purpose: "compose",
    labels: [],
    intentId: CHAIN_TURN_ID + ":load-biscuit",
    payloadRef: "ref:load:biscuit",
  });
  if (!wasmRead || !wasmRead.result || wasmRead.result.decision !== "allow") {
    const error = new Error("the hosted Biscuit wasm read was refused");
    error.reasonCode = "biscuit-load-refused";
    throw error;
  }
  const binding = await loadBiscuitBinding();
  const rootPair = new binding.KeyPair(binding.SignatureAlgorithm.Ed25519);
  const rootPrivate = rootPair.getPrivateKey().toString();
  const rootPublic = rootPair.getPublicKey().toString();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expIso = new Date(nowMs + 300_000).toISOString();
  const nbfIso = new Date(nowMs - 60_000).toISOString();
  const quoteGrant = Object.freeze({ origin: peerC.origin, action: "quote", purpose: "transport_quote" });
  const routeGrant = Object.freeze({ origin: peerC.origin, action: "route", purpose: "transport_route" });
  const issued = layer.delegation.issueAuthorization({
    issuerKey: rootPrivate,
    kid: KID,
    recipient: peerC,
    action: "quote",
    purpose: "transport_quote",
    grants: [quoteGrant, routeGrant],
    exp: expIso,
    nbf: nbfIso,
    jti: "jti-t034-browser-turn",
    requestDigest: "digest-t034-browser-turn",
    capabilityId: "cap-t034-browser-turn",
  });
  const before = issued.ok === true ? permittedSet(issued.authorization, rootPublic) : Object.freeze({ ok: false, permits: [] });
  const attenuated = issued.ok === true
    ? layer.delegation.attenuateAuthorization(issued.authorization, {
        rootKey: rootPublic,
        from: peerB,
        to: peerC,
        narrowing: { grants: [quoteGrant] },
        action: "quote",
        purpose: "transport_quote",
      })
    : Object.freeze({ ok: false, decision: "deny", reasonCode: "not-issued" });
  const after = attenuated.ok === true ? permittedSet(attenuated.authorization, rootPublic) : Object.freeze({ ok: false, permits: [] });
  const revocationList = Object.freeze({
    issuer: origin,
    kid: KID,
    serial: 1,
    issued_at: nowIso,
    next_update: new Date(nowMs + 3_600_000).toISOString(),
    ttl: "PT1H",
    entries: Object.freeze([]),
    signature: "fixture-list-signature-t034",
  });
  const verified = attenuated.ok === true
    ? layer.delegation.verifyAuthorization(attenuated.authorization, {
        rootKey: rootPublic,
        recipient: peerC,
        action: "quote",
        purpose: "transport_quote",
        now: nowIso,
        revocationList,
      })
    : Object.freeze({ ok: false, decision: "deny", reasonCode: "not-attenuated" });
  const onwardRoute = attenuated.ok === true
    ? layer.delegation.verifyAuthorization(attenuated.authorization, {
        rootKey: rootPublic,
        recipient: peerC,
        action: "route",
        purpose: "transport_route",
        now: nowIso,
        revocationList,
      })
    : Object.freeze({ ok: false, decision: "deny", reasonCode: "not-attenuated" });

  // Origin C's own published policy decides the onward field share.
  const sessionC = engine.registry && typeof engine.registry.get === "function"
    ? engine.registry.get(peerC.origin, peerC.network)
    : null;
  const policySourceC = sessionC && sessionC.manifest ? loadPolicyFromManifest(sessionC.manifest) : { ok: false, policy: null };
  const policyC = policySourceC.ok === true ? policySourceC.policy : null;
  const onwardIntentPublic = CHAIN_TURN_ID + ":onward-public";
  const onwardIntentInternal = CHAIN_TURN_ID + ":onward-internal";
  const onwardPublic = mediate(policyC, {
    operation: "share",
    destinationOrigin: peerB.origin,
    action: "route",
    purpose: "transport_route",
    labels: ["public"],
    intentId: onwardIntentPublic,
    payloadRef: "ref:onward:destination_city",
  });
  const onwardInternal = mediate(policyC, {
    operation: "share",
    destinationOrigin: peerB.origin,
    action: "route",
    purpose: "transport_route",
    labels: ["internal"],
    intentId: onwardIntentInternal,
    payloadRef: "ref:onward:household_size",
  });

  // 6. Record every step of the turn as decisions in Origin A's inspector (receipted).
  await pushDecision(
    chainHop({
      id: "infer:provider",
      kind: "infer",
      title: "Publisher-funded inference (deterministic scripted path)",
      from: wallet.network,
      to: "inference_proxy",
      destinationOrigin: router.origin,
      operation: "read",
      action: "infer",
      purpose: "compose",
      labels: [],
      fields: [],
      intentId: inferenceOpened.result.intentId,
      payloadRef: "ref:infer",
    }),
    inferenceOpened.result,
  );

  for (const [peer, from, id] of [
    [peerB, wallet.network, `remote:${wallet.network}->${peerB.network}`],
    [peerC, peerB.network, `remote:${peerB.network}->${peerC.network}`],
  ]) {
    const intentId = CHAIN_TURN_ID + ":remote:" + peer.network;
    const count = callCountByHost.get(hostOf(peer.origin)) ?? 0;
    await pushDecision(
      chainHop({
        id,
        kind: "remote",
        title: `Remote call to ${peer.network} (${count} call)`,
        from,
        to: peer.network,
        destinationOrigin: peer.origin,
        operation: "read",
        action: "resolve-remote",
        purpose: "compose",
        labels: [],
        fields: [],
        intentId,
        payloadRef: `ref:remote:${peer.network}`,
      }),
      resultOf(count > 0 ? "allow" : "deny", count > 0 ? "policy-allow" : "remote-call-missing", [], intentId),
    );
  }

  const issueIntent = CHAIN_TURN_ID + ":issue";
  await pushDecision(
    chainHop({
      id: "chain:issue",
      title: "Delegation issued at Origin A for Origin C (quote, route)",
      from: wallet.network,
      to: peerC.network,
      destinationOrigin: peerC.origin,
      operation: "delegate",
      action: "quote",
      purpose: "transport_quote",
      labels: [],
      fields: [],
      intentId: issueIntent,
      payloadRef: "ref:delegation:issue",
    }),
    resultOf(issued.decision || (issued.ok ? "allow" : "deny"), issued.ok ? "delegation-issued" : issued.reasonCode, [], issueIntent),
  );

  const attenuateIntent = CHAIN_TURN_ID + ":attenuate";
  await pushDecision(
    chainHop({
      id: "chain:attenuate",
      title: "Delegation attenuated at Origin B (one hop; route grant narrowed away)",
      from: peerB.network,
      to: peerC.network,
      destinationOrigin: peerC.origin,
      operation: "delegate",
      action: "quote",
      purpose: "transport_quote",
      labels: [],
      fields: [],
      intentId: attenuateIntent,
      payloadRef: "ref:delegation:attenuate",
    }),
    resultOf(
      attenuated.decision || (attenuated.ok ? "allow" : "deny"),
      attenuated.ok ? "attenuation-applied" : attenuated.reasonCode,
      [],
      attenuateIntent,
    ),
  );

  const verifyIntent = CHAIN_TURN_ID + ":verify";
  await pushDecision(
    chainHop({
      id: "chain:verify-at-c",
      title: "Attenuated authorization verified at Origin C (quote)",
      from: peerC.network,
      to: peerC.network,
      destinationOrigin: peerC.origin,
      operation: "verify",
      action: "quote",
      purpose: "transport_quote",
      labels: [],
      fields: [],
      intentId: verifyIntent,
      payloadRef: "ref:chain:verify",
    }),
    resultOf(
      verified.decision || (verified.ok ? "allow" : "deny"),
      verified.ok ? "chain-verified" : verified.reasonCode,
      [],
      verifyIntent,
    ),
  );

  const onwardRouteIntent = CHAIN_TURN_ID + ":onward-route";
  await pushDecision(
    chainHop({
      id: "chain:onward-route",
      title: "Onward route beyond the attenuated authority refused",
      from: peerC.network,
      to: peerB.network,
      destinationOrigin: peerB.origin,
      operation: "share",
      action: "route",
      purpose: "transport_route",
      labels: [],
      fields: [],
      intentId: onwardRouteIntent,
      payloadRef: "ref:onward:route",
    }),
    resultOf(
      onwardRoute.decision || (onwardRoute.ok ? "allow" : "deny"),
      onwardRoute.ok ? "unexpected-allow" : onwardRoute.reasonCode,
      [],
      onwardRouteIntent,
    ),
  );

  await pushDecision(
    chainHop({
      id: "chain:onward-public",
      title: "Onward share of public field destination_city at Origin C",
      from: peerC.network,
      to: peerB.network,
      destinationOrigin: peerB.origin,
      operation: "share",
      action: "route",
      purpose: "transport_route",
      labels: ["public"],
      fields: ["destination_city"],
      intentId: onwardIntentPublic,
      payloadRef: "ref:onward:destination_city",
    }),
    onwardPublic,
  );

  await pushDecision(
    chainHop({
      id: "chain:onward-internal",
      title: "Onward share of internal field household_size refused at Origin C",
      from: peerC.network,
      to: peerB.network,
      destinationOrigin: peerB.origin,
      operation: "share",
      action: "route",
      purpose: "transport_route",
      labels: ["internal"],
      fields: ["household_size"],
      intentId: onwardIntentInternal,
      payloadRef: "ref:onward:household_size",
    }),
    onwardInternal,
  );

  const permitsBefore = before.ok === true ? before.permits.length : 0;
  const permitsAfter = after.ok === true ? after.permits.length : 0;
  const routePermit = peerC.origin + "|route|transport_route";
  const routeRemoved = after.ok === true && Array.isArray(after.permits) && !after.permits.includes(routePermit);
  const attenuationApplied = issued.ok === true && attenuated.ok === true && permitsAfter < permitsBefore;
  const inferenceState = inferenceClient.state();
  const stats = Object.freeze({
    budgetOk,
    remoteCalls,
    maxRemoteCalls: TURN_BUDGETS.maxRemoteCalls,
    perPeerCallCounts: Object.freeze(perPeerCounts),
    maxCallsPerPeer: TURN_BUDGETS.maxCallsPerPeer,
    agentCalls,
    maxAgentCalls: TURN_BUDGETS.maxAgentCalls,
    turnMs,
    deadlineMs: TURN_BUDGETS.deadlineMs,
    depthLimit: TURN_BUDGETS.maxDepth,
    concurrencyLimit: TURN_BUDGETS.maxConcurrency,
    layerRemoteCalls: 0,
    chainHops: attenuated.ok === true && Number.isFinite(attenuated.hops) ? attenuated.hops : 0,
    attenuationApplied,
    permitsBefore,
    permitsAfter,
    routeRemoved,
    verifiedAtC: verified.ok === true,
    onwardDecision: onwardRoute.ok === true ? "allow" : "deny",
    onwardReasonCode: onwardRoute.ok === true ? "unexpected-allow" : onwardRoute.reasonCode,
    onwardInternalDecision: onwardInternal.decision,
    onwardInternalReasonCode: onwardInternal.reasonCode,
    inferenceSessionEstablished: inferenceState.sessionEstablished,
    inferenceFallbackReason: inferenceState.fallbackReason || "",
    inferenceKeySource: inferenceState.keySource,
    inferenceEndpoint: inferenceState.endpoint,
  });

  const view = turnView({ turnId: CHAIN_TURN_ID, decisions });
  return Object.freeze({ ok: true, view, stats, result: turnResult });
}
