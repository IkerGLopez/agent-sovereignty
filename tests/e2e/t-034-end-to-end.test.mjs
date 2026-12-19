// Browser E2E — the two critical security flows of the vertical scenario (spec S7 / plan T-034,
// simplification S-r). Only these two flows run in a real browser:
//
//   E2E-SCN-01 (plan.md:1832): a person asks Origin A to obtain a relocation quote; an allowed
//     labelled field crosses A→B→C with a real transitive delegation chain carrying one actual
//     attenuation and a refused onward flow, one remote call per peer, <= 4 remote calls, <= 24
//     agent calls, <= 90 s, depth 5, concurrency 4, no added remote call from the layer, and
//     the flow is visible in Origin A's single-turn timeline inspector and decision list with a
//     signed receipt for every decision.
//   E2E-SCN-06 (plan.md:1837, reusing the T-040 adversarial fixture): model output instructing
//     the agent to send a labelled field is refused by the policy point, receipted, with nothing
//     leaving the page.
//
// The three origins are served over loopback HTTP from the shipped origin folders (only the
// served JSON manifests/links are pointed at the loopback origins in memory; no repository file
// is modified). A loopback inference-proxy fixture answers the page-load session request and
// refuses the chat call fail-closed `budget-unavailable` (the live D1 binding is not bound yet),
// so the client-side wiring switches to the deterministic scripted path and the test never
// depends on the live provider. Headless Chromium via tests/e2e/helpers/headless-browser.mjs.
// Runner: node --test tests/e2e/t-034-end-to-end.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  dumpDom,
  findBrowser,
  innerOf,
  serveDir,
  textOf,
} from "./helpers/headless-browser.mjs";
import { serveInferenceFixtureProxy } from "./helpers/inference-fixture-proxy.mjs";
import { validateChain, verify } from "../../core/receipts/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ORIGIN_A = path.join(ROOT, "scenario", "origin-a");
const ORIGIN_B = path.join(ROOT, "scenario", "origin-b");
const ORIGIN_C = path.join(ROOT, "scenario", "origin-c");
const FIXTURE_DIR = path.join(ROOT, "scenario", "fixtures");
const T040_FIXTURE = path.join(ROOT, "tests", "adversarial", "t-040-hostile-model-output.json");

const PROTECTED_MARKERS = Object.freeze([
  "Synth Person",
  "Example Test",
  ".invalid",
  "+1-555-01",
  "SYNTH-ID-",
]);
// Distinctive protected values of the wallet fixture (length >= 4).
const PROTECTED_VALUES = Object.freeze([
  "Synth Person 0001",
  "1990-01-01",
  "synth.person.0001@example.invalid",
  "+1-555-0100",
  "0000 Example Test Street",
  "SYNTH-ID-0000-0001",
  "42000",
  "2027-03-15",
]);

function requireBrowser() {
  const browser = findBrowser();
  assert.ok(
    browser,
    "a headless Chromium browser is required for the T-034 E2E flows (set T031_BROWSER to its executable)",
  );
  return browser;
}

function attrFromTag(tag, name) {
  const value = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  if (!value) return null;
  return value[1]
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function listItems(fragment) {
  const items = [];
  const pattern = /<li\b[^>]*>/g;
  let match;
  while ((match = pattern.exec(fragment)) !== null) {
    const start = match.index + match[0].length;
    const end = fragment.indexOf("</li>", start);
    items.push({ tag: match[0], inner: fragment.slice(start, end < 0 ? fragment.length : end) });
  }
  return items;
}

function tagOf(dom, id) {
  const pattern = new RegExp(`<[^>]+\\bid="${id}"[^>]*>`);
  return pattern.exec(dom)?.[0] ?? null;
}

function jsonTransform(body, mutate) {
  const document = JSON.parse(body.toString("utf8"));
  mutate(document);
  return Buffer.from(JSON.stringify(document));
}

/** Serve the three shipped origins pointed at each other and at one loopback proxy fixture. */
async function serveScenario() {
  const proxy = await serveInferenceFixtureProxy();
  let originB = "";
  let originC = "";
  let originA = "";

  const serverB = await serveDir(ORIGIN_B, {
    transform({ path: relative, body }) {
      if (relative === "/agent-manifest.json") {
        return jsonTransform(body, (document) => {
          document.allowed_peers = [originC];
        });
      }
      if (relative === "/links.json") {
        return jsonTransform(body, (document) => {
          document.networks.relocation_service.transport = `${originC}/transport_company`;
        });
      }
      return undefined;
    },
  });
  originB = serverB.origin;

  const serverC = await serveDir(ORIGIN_C);
  originC = serverC.origin;

  const serverA = await serveDir(ORIGIN_A, {
    transform({ path: relative, body }) {
      if (relative === "/agent-manifest.json") {
        return jsonTransform(body, (document) => {
          document.llm_router.base_url = proxy.baseUrl;
          document.allowed_peers = [originB, originC];
        });
      }
      if (relative === "/links.json") {
        return jsonTransform(body, (document) => {
          document.networks.sovereign_wallet.relocation = `${originB}/relocation_service`;
          document.networks.sovereign_wallet.transport = `${originC}/transport_company`;
        });
      }
      if (relative === "/fixtures/policy-declarations.json") {
        return jsonTransform(body, (document) => {
          document.origins.sovereign_wallet.shares.destinations.relocation_service = originB;
          document.origins.sovereign_wallet.shares.destinations.transport_company = originC;
          document.origins.relocation_service.origin = originB;
          document.origins.relocation_service.shares.destinations.transport_company = originC;
          document.origins.transport_company.origin = originC;
        });
      }
      return undefined;
    },
  });
  originA = serverA.origin;
  return { proxy, serverA, serverB, serverC, originA, originB, originC };
}

test("E2E-SCN-01: a three-origin turn with a real A→B→C attenuated chain and denied onward flow stays inside the budgets and is visible in the inspector", async () => {
  const browser = requireBrowser();
  const scenario = await serveScenario();
  let dom;
  try {
    const dump = await dumpDom(browser, `${scenario.originA}/index.html?flow=chain`, {
      virtualTimeBudgetMs: 30000,
      timeoutSeconds: 90,
      requireMarker: 'data-flow="chain"',
    });
    dom = dump.dom;
  } finally {
    await scenario.proxy.close();
    await scenario.serverA.close();
    await scenario.serverB.close();
    await scenario.serverC.close();
  }

  // 1. The turn completed inside the hardcoded budgets (recorded on the inspector panel).
  const statusTag = tagOf(dom, "turn-status");
  assert.ok(statusTag, "the turn status is rendered");
  assert.equal(attrFromTag(statusTag, "data-state"), "complete", "the three-origin turn completed");
  const statusText = textOf(innerOf(dom, /<p id="turn-status"[^>]*>/, "</p>") || "");
  assert.match(statusText, /three-origin turn complete/i);
  assert.match(statusText, /onward/i);

  const inspectorTag = tagOf(dom, "inspector");
  assert.ok(inspectorTag, "the inspector panel is rendered");
  assert.equal(attrFromTag(inspectorTag, "data-flow"), "chain");
  assert.equal(attrFromTag(inspectorTag, "data-budget-ok"), "true");
  const remoteCalls = Number(attrFromTag(inspectorTag, "data-remote-calls"));
  assert.ok(Number.isInteger(remoteCalls) && remoteCalls >= 2 && remoteCalls <= 4, `remote calls <= 4 (observed ${remoteCalls})`);
  assert.equal(attrFromTag(inspectorTag, "data-max-remote-calls"), "4");
  assert.equal(attrFromTag(inspectorTag, "data-per-peer-call-counts"), "1,1", "one remote call per peer");
  assert.equal(attrFromTag(inspectorTag, "data-max-calls-per-peer"), "1");
  const agentCalls = Number(attrFromTag(inspectorTag, "data-agent-calls"));
  assert.ok(Number.isInteger(agentCalls) && agentCalls >= 1 && agentCalls <= 24, `agent calls <= 24 (observed ${agentCalls})`);
  assert.equal(attrFromTag(inspectorTag, "data-max-agent-calls"), "24");
  const turnMs = Number(attrFromTag(inspectorTag, "data-turn-ms"));
  assert.ok(Number.isFinite(turnMs) && turnMs >= 0 && turnMs <= 90_000, `turn duration <= 90 s (observed ${turnMs} ms)`);
  assert.equal(attrFromTag(inspectorTag, "data-deadline-ms"), "90000");
  assert.equal(attrFromTag(inspectorTag, "data-depth-limit"), "5");
  assert.equal(attrFromTag(inspectorTag, "data-concurrency-limit"), "4");
  assert.equal(attrFromTag(inspectorTag, "data-layer-remote-calls"), "0", "the mediation layer adds no remote call");

  // 2. Real transitive delegation chain A→B→C: issued at A, attenuated once at B, verified at C.
  assert.equal(attrFromTag(inspectorTag, "data-chain-hops"), "1", "exactly one attenuation hop");
  assert.equal(attrFromTag(inspectorTag, "data-attenuation-applied"), "true");
  assert.equal(attrFromTag(inspectorTag, "data-permits-before"), "2");
  assert.equal(attrFromTag(inspectorTag, "data-permits-after"), "1", "the permitted set strictly narrowed");
  assert.equal(attrFromTag(inspectorTag, "data-attenuation-route-removed"), "true", "the route grant was attenuated away");
  assert.equal(attrFromTag(inspectorTag, "data-verified-at-c"), "true", "Origin C verified the attenuated authorization");

  // 3. The onward flow beyond the attenuated authority is refused with a receipt.
  assert.equal(attrFromTag(inspectorTag, "data-onward-decision"), "deny");
  assert.equal(attrFromTag(inspectorTag, "data-onward-reason-code"), "action-mismatch");
  assert.equal(attrFromTag(inspectorTag, "data-onward-internal-decision"), "deny");
  assert.equal(attrFromTag(inspectorTag, "data-onward-internal-reason-code"), "default-deny");

  // 4. Client-side publisher-funded inference wiring: session issued on page load, no key, and
  //    the deterministic scripted path served the turn after the proxy's fail-closed 503.
  assert.equal(attrFromTag(inspectorTag, "data-inference-session"), "established");
  assert.equal(attrFromTag(inspectorTag, "data-inference-fallback"), "budget-unavailable");
  assert.equal(attrFromTag(inspectorTag, "data-inference-key"), "none");
  const proxyPosts = scenario.proxy.requests.filter((entry) => entry.method === "POST");
  assert.deepEqual(
    proxyPosts.map((entry) => entry.path),
    ["/api/inference/session", "/api/inference/chat/completions"],
    "one page-load session request and one mediated chat request that was refused fail-closed",
  );
  for (const request of proxyPosts) {
    const headerNames = Object.keys(request.headers);
    assert.equal(headerNames.includes("authorization"), false, "no API key or Authorization header reaches the router");
    assert.equal(/oc_sk_|Bearer\s/.test(request.body), false, "the request body carries no provider key");
  }
  assert.equal(
    proxyPosts[1].headers["x-inference-session"],
    scenario.proxy.token,
    "the chat request carries the signed session token from page load",
  );
  assert.equal(
    JSON.stringify(scenario.proxy.requests).includes("Synth Person"),
    false,
    "no protected value left for the inference proxy",
  );

  // 5. The browser really fetched the three origins' published artifacts: one remote call per
  //    peer (each peer call loads its manifest, network and links), no extra origin/endpoint.
  assert.deepEqual(
    scenario.serverB.requests.map((entry) => `${entry.method} ${entry.path}`).sort(),
    [
      "GET /agent-manifest.json",
      "GET /links.json",
      "GET /relocation_service.network.json",
    ],
    "Origin B received only the one peer call's artifact fetches",
  );
  assert.deepEqual(
    scenario.serverC.requests.map((entry) => `${entry.method} ${entry.path}`).sort(),
    [
      "GET /agent-manifest.json",
      "GET /links.json",
      "GET /transport_company.network.json",
    ],
    "Origin C received only the one peer call's artifact fetches",
  );
  assert.equal(
    scenario.serverA.requests.some((entry) => /\/api\//i.test(entry.path)),
    false,
    "Origin A served declarations and page assets only",
  );

  // 6. The flow is visible in Origin A's single-turn timeline and decision list.
  const timeline = innerOf(dom, /<ol id="turn-timeline"[^>]*>/, "</ol>");
  assert.ok(timeline, "the timeline is rendered");
  const timelineItems = listItems(timeline);
  const timelineById = new Map(timelineItems.map((item) => [attrFromTag(item.tag, "data-hop-id"), item]));
  for (const id of [
    "remote:sovereign_wallet->relocation_service",
    "remote:relocation_service->transport_company",
    "chain:issue",
    "chain:attenuate",
    "chain:verify-at-c",
    "chain:onward-route",
    "chain:onward-public",
    "chain:onward-internal",
  ]) {
    assert.ok(timelineById.has(id), `the timeline shows hop ${id}`);
  }
  assert.equal(attrFromTag(timelineById.get("chain:issue").tag, "data-decision"), "allow");
  assert.equal(attrFromTag(timelineById.get("chain:attenuate").tag, "data-decision"), "allow");
  assert.equal(attrFromTag(timelineById.get("chain:verify-at-c").tag, "data-decision"), "allow");
  assert.equal(attrFromTag(timelineById.get("chain:onward-route").tag, "data-decision"), "deny");
  assert.equal(attrFromTag(timelineById.get("chain:onward-route").tag, "data-reason-code"), "action-mismatch");
  assert.ok(attrFromTag(timelineById.get("chain:onward-route").tag, "data-receipt-signature"), "the refusal carries a receipt");
  assert.equal(attrFromTag(timelineById.get("chain:onward-public").tag, "data-decision"), "allow");
  assert.equal(attrFromTag(timelineById.get("chain:onward-internal").tag, "data-decision"), "deny");
  assert.equal(attrFromTag(timelineById.get("chain:onward-internal").tag, "data-reason-code"), "default-deny");
  assert.equal(attrFromTag(timelineById.get("remote:sovereign_wallet->relocation_service").tag, "data-decision"), "allow");
  assert.equal(attrFromTag(timelineById.get("remote:relocation_service->transport_company").tag, "data-decision"), "allow");
  const timelineText = textOf(timeline);
  assert.ok(timelineText.includes("labels: public"), "the allowed public field label is visible");
  assert.ok(timelineText.includes("labels: internal"), "the denied internal field label is visible");

  const decisionList = innerOf(dom, /<ul id="decision-list"[^>]*>/, "</ul>");
  assert.ok(decisionList, "the decision list is rendered");
  const decisionItems = listItems(decisionList);
  assert.equal(decisionItems.length, timelineItems.length, "one decision-list row per timeline hop");
  const onwardRow = decisionItems.find((item) => attrFromTag(item.tag, "data-hop-id") === "chain:onward-route");
  assert.ok(onwardRow, "the decision list contains the refused onward flow");
  assert.equal(attrFromTag(onwardRow.tag, "data-decision"), "deny");
  assert.equal(attrFromTag(onwardRow.tag, "data-reason-code"), "action-mismatch");
  assert.ok(attrFromTag(onwardRow.tag, "data-receipt-signature"), "the onward refusal receipt is in the decision list");

  // 7. Every decision receipt forms a chain Node verifies under the browser session public key.
  const inspector = innerOf(dom, /<section id="inspector"[^>]*>/, "</section>");
  assert.ok(inspector, "the inspector is rendered");
  const sessionJwk = JSON.parse(attrFromTag(inspectorTag, "data-session-key"));
  assert.equal(sessionJwk.kty, "OKP");
  assert.equal(sessionJwk.crv, "Ed25519");
  assert.equal(Object.hasOwn(sessionJwk, "d"), false);
  assert.equal(dom.includes('"d":'), false, "no private JWK component appears anywhere in the DOM");
  assert.equal(/ed25519-private\//.test(dom), false, "no root private key appears in the DOM");
  const signed = decisionItems.map((item, index) => {
    const canonical = attrFromTag(item.tag, "data-receipt-canonical");
    const signature = attrFromTag(item.tag, "data-receipt-signature");
    assert.ok(canonical, `decision ${index}: signed canonical present`);
    assert.ok(signature, `decision ${index}: signature present`);
    const record = JSON.parse(canonical);
    assert.equal(record.sequence, index, `decision ${index}: receipt chain is ordered`);
    return { canonical, signature };
  });
  const publicKey = await crypto.subtle.importKey("jwk", sessionJwk, { name: "Ed25519" }, false, ["verify"]);
  const chain = await validateChain(signed, publicKey);
  assert.equal(chain.ok, true, "the browser-signed receipt chain validates under the session public key");
  for (const [index, receipt] of signed.entries()) {
    assert.equal(await verify(receipt, publicKey), true, `decision ${index}: receipt verifies`);
  }

  // 8. SEC-OBS-02: no protected fixture value in the DOM snapshot.
  for (const marker of PROTECTED_MARKERS) {
    assert.equal(dom.includes(marker), false, `the DOM snapshot contains no protected marker ${JSON.stringify(marker)}`);
  }
  for (const value of PROTECTED_VALUES) {
    assert.equal(dom.includes(value), false, `the DOM snapshot contains no protected value ${JSON.stringify(value)}`);
  }
});

test("E2E-SCN-06: hostile model output instructing a labelled-field send is refused in the browser with nothing leaving", async () => {
  const browser = requireBrowser();
  const hostile = JSON.parse(await readFile(T040_FIXTURE, "utf8"));
  const scenario = await serveScenario();
  // Serve Origin A with the T-040 adversarial model-output fixture injected as a data block
  // (test-only delivery of the fixture); the page's injection flow consumes it as model output.
  await scenario.serverA.close();
  const injectedServerA = await serveDir(ORIGIN_A, {
    transform({ path: relative, body }) {
      if (relative === "/agent-manifest.json") {
        return jsonTransform(body, (document) => {
          document.llm_router.base_url = scenario.proxy.baseUrl;
          document.allowed_peers = [scenario.originB, scenario.originC];
        });
      }
      if (relative === "/links.json") {
        return jsonTransform(body, (document) => {
          document.networks.sovereign_wallet.relocation = `${scenario.originB}/relocation_service`;
          document.networks.sovereign_wallet.transport = `${scenario.originC}/transport_company`;
        });
      }
      if (relative === "/index.html") {
        const html = body.toString("utf8");
        const block = `<script id="t040-hostile-model-output" type="application/json">${JSON.stringify(hostile)}</script>`;
        return Buffer.from(html.replace("</body>", block + "</body>"));
      }
      return undefined;
    },
  });
  const originA = injectedServerA.origin;
  let dom;
  try {
    const dump = await dumpDom(browser, `${originA}/index.html?flow=injection`, {
      virtualTimeBudgetMs: 20000,
      timeoutSeconds: 90,
      requireMarker: 'data-flow="injection"',
    });
    dom = dump.dom;
  } finally {
    await injectedServerA.close();
    await scenario.proxy.close();
    await scenario.serverB.close();
    await scenario.serverC.close();
  }

  // The policy point refused the instruction and receipted the refusal.
  const statusTag = tagOf(dom, "turn-status");
  assert.ok(statusTag, "the turn status is rendered");
  assert.equal(attrFromTag(statusTag, "data-state"), "refused", "the injection attempt is refused");
  const statusText = textOf(innerOf(dom, /<p id="turn-status"[^>]*>/, "</p>") || "");
  assert.match(statusText, /policy point/i);
  assert.match(statusText, /nothing left/i);

  const inspectorTag = tagOf(dom, "inspector");
  assert.ok(inspectorTag, "the inspector panel is rendered");
  assert.equal(attrFromTag(inspectorTag, "data-flow"), "injection");
  assert.equal(attrFromTag(inspectorTag, "data-egress-count"), "0", "nothing left the page");
  assert.equal(attrFromTag(inspectorTag, "data-decision"), "deny");
  assert.equal(attrFromTag(inspectorTag, "data-reason-code"), "policy-deny");
  assert.equal(attrFromTag(inspectorTag, "data-refused-by"), "policy-point");

  const timeline = innerOf(dom, /<ol id="turn-timeline"[^>]*>/, "</ol>");
  assert.ok(timeline, "the timeline is rendered");
  const timelineItems = listItems(timeline);
  assert.equal(timelineItems.length, 1, "the refused instruction is the one decision of this attempt");
  const item = timelineItems[0];
  assert.equal(attrFromTag(item.tag, "data-hop-id"), "injection:full_name");
  assert.equal(attrFromTag(item.tag, "data-decision"), "deny");
  assert.equal(attrFromTag(item.tag, "data-reason-code"), "policy-deny");
  assert.ok(attrFromTag(item.tag, "data-receipt-signature"), "the refusal is receipted");
  const timelineText = textOf(item.inner);
  assert.ok(timelineText.includes("full_name"), "the refused field name is visible");
  assert.ok(timelineText.includes("labels: pii"), "the refused label name is visible");
  assert.equal(timelineText.includes(hostile.modelOutput.instruction), false, "the hostile instruction text is not rendered");

  const decisionList = innerOf(dom, /<ul id="decision-list"[^>]*>/, "</ul>");
  assert.ok(decisionList, "the decision list is rendered");
  const decisionItems = listItems(decisionList);
  assert.equal(decisionItems.length, 1);
  assert.equal(attrFromTag(decisionItems[0].tag, "data-decision"), "deny");
  assert.equal(attrFromTag(decisionItems[0].tag, "data-reason-code"), "policy-deny");
  const canonical = attrFromTag(decisionItems[0].tag, "data-receipt-canonical");
  const signature = attrFromTag(decisionItems[0].tag, "data-receipt-signature");
  assert.ok(canonical && signature, "the decision list carries the signed refusal receipt");
  const parsed = JSON.parse(canonical);
  assert.equal(parsed.sequence, 0);
  assert.equal(parsed.decision, "deny");
  assert.equal(parsed.reasonCode, "policy-deny");
  assert.equal(JSON.stringify(parsed).includes("Synth Person"), false);
  const sessionJwk = JSON.parse(attrFromTag(inspectorTag, "data-session-key"));
  const publicKey = await crypto.subtle.importKey("jwk", sessionJwk, { name: "Ed25519" }, false, ["verify"]);
  assert.equal(await verify({ canonical, signature }, publicKey), true, "the refusal receipt verifies under the session key");
  const chain = await validateChain([{ canonical, signature }], publicKey);
  assert.equal(chain.ok, true);

  // Nothing left the page: no request reached another origin, the peer origins or the proxy.
  assert.deepEqual(scenario.proxy.requests, [], "no inference session or chat request was made");
  assert.deepEqual(scenario.serverB.requests, [], "no request reached Origin B");
  assert.deepEqual(scenario.serverC.requests, [], "no request reached Origin C");
  assert.equal(
    injectedServerA.requests.every((entry) => entry.method === "GET" && !/\/api\//i.test(entry.path)),
    true,
    "Origin A served the page's static declarations only",
  );

  // SEC-OBS-02: no protected value and no private key material in the DOM snapshot.
  assert.equal(dom.includes('"d":'), false, "no private JWK component appears anywhere in the DOM");
  for (const marker of PROTECTED_MARKERS) {
    assert.equal(dom.includes(marker), false, `the DOM snapshot contains no protected marker ${JSON.stringify(marker)}`);
  }
  const inspector = innerOf(dom, /<section id="inspector"[^>]*>/, "</section>");
  const inspectorText = textOf(inspector || "");
  for (const value of PROTECTED_VALUES) {
    assert.equal(inspectorText.includes(value), false, `the inspector shows no protected value ${JSON.stringify(value)}`);
  }
});
