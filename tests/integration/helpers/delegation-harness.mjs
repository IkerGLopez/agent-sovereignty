// Offline harness for the T-023 delegation adapter integration tests (IT-CRY-04, ADV-PEER-01).
//
// It reuses the shared mediation harness (tests/integration/helpers/mediation-harness.mjs) for
// the vendored, unmodified reference runtime `Engine`, the repository root and the rejection
// helper, and adds the three origins of the fixed A→B→C path:
//
//   https://agent-sovereignty-origin-a.pages.dev  origin A (network `sovereign_wallet`): links.json
//                          symbolic refs `relocation` -> B and `transport` -> C (scenario/origin-a/links.json)
//   https://agent-sovereignty-origin-b.pages.dev  origin B (network `relocation_service`):
//                          `transport` -> C (scenario/origin-b/links.json)
//   https://agent-sovereignty-origin-c.pages.dev  origin C (network `transport_company`): the leaf peer
//
// The `links.json` documents are the shipped scenario documents, read from disk and served
// unmodified, so the path under test is the repository's real fixed A→B→C path. The loader
// records every request it serves in `networkLog`, so a test can assert that a refused symbolic
// reference produced zero fetches. No network, no browser, no dependency.
import { readFile } from "node:fs/promises";
import path from "node:path";

import { Engine, ROOT, hashTree, rejectionOf } from "./mediation-harness.mjs";

export { Engine, ROOT, hashTree, rejectionOf };

export const ORIGIN_A = "https://agent-sovereignty-origin-a.pages.dev";
export const ORIGIN_B = "https://agent-sovereignty-origin-b.pages.dev";
export const ORIGIN_C = "https://agent-sovereignty-origin-c.pages.dev";

export const NETWORK_A = "sovereign_wallet";
export const NETWORK_B = "relocation_service";
export const NETWORK_C = "transport_company";

/** Canonical peer identities (origin + peer network folder) of the fixed path. */
export const PEER_B_IDENTITY = ORIGIN_B + "/" + NETWORK_B;
export const PEER_C_IDENTITY = ORIGIN_C + "/" + NETWORK_C;

const SCENARIO_DIR = Object.freeze({
  [ORIGIN_A]: "origin-a",
  [ORIGIN_B]: "origin-b",
  [ORIGIN_C]: "origin-c",
});

function manifestFor(origin) {
  const network = origin === ORIGIN_A ? NETWORK_A : origin === ORIGIN_B ? NETWORK_B : NETWORK_C;
  const manifest = {
    brand: "T-023 delegation fixture " + origin,
    networks: [{ name: network, front_man: network + "_front", hocon: "./" + network + ".network.json" }],
    llm_router: { base_url: "http://localhost:8194/v1", mock: true },
    peer_policy: { mode: "closed" },
    deployment: { mode: "static" },
  };
  if (origin === ORIGIN_A) manifest.allowed_peers = [ORIGIN_B, ORIGIN_C];
  return manifest;
}

function networkFor(origin) {
  const network = origin === ORIGIN_A ? NETWORK_A : origin === ORIGIN_B ? NETWORK_B : NETWORK_C;
  const front = network + "_front";
  const linkSlots = origin === ORIGIN_A
    ? { relocation: {}, transport: {} }
    : origin === ORIGIN_B
      ? { transport: {} }
      : {};
  const tools = origin === ORIGIN_A ? ["relocation"] : origin === ORIGIN_B ? ["transport"] : [];
  return {
    metadata: { description: "T-023 delegation fixture network at " + origin, sample_queries: ["hello"] },
    llm_config: { model_name: "scripted-model" },
    max_steps: 4,
    link_slots: linkSlots,
    tools: [
      {
        name: front,
        function: {
          description: "T-023 fixture front agent of " + network + ".",
          parameters: { type: "object", properties: { request: { type: "string" } }, required: ["request"] },
        },
        instructions: "You are the fixture front agent of " + network + ".",
        tools,
      },
    ],
  };
}

/**
 * Load the three shipped scenario `links.json` documents, keyed by the origin that publishes them.
 * @returns {Promise<Record<string, object>>}
 */
export async function loadScenarioLinks() {
  const links = {};
  for (const [origin, directory] of Object.entries(SCENARIO_DIR)) {
    const file = path.join(ROOT, "scenario", directory, "links.json");
    links[origin] = JSON.parse(await readFile(file, "utf8"));
  }
  return links;
}

/**
 * Create one fixture environment serving the three origins of the fixed A→B→C path.
 * @returns {Promise<object>} fixture with `links`, `loader`, `networkLog`, `createEngine(origin)`,
 *   `linksFor(origin)` and `urlsFor(origin)`.
 */
export async function createDelegationFixture() {
  const links = await loadScenarioLinks();
  const networkLog = [];
  const served = [];

  function respond(url, method) {
    for (const origin of Object.keys(SCENARIO_DIR)) {
      const network = origin === ORIGIN_A ? NETWORK_A : origin === ORIGIN_B ? NETWORK_B : NETWORK_C;
      if (url === origin + "/agent-manifest.json") return Response.json(manifestFor(origin));
      if (url === origin + "/" + network + ".network.json") return Response.json(networkFor(origin));
      if (url === origin + "/links.json") return Response.json(links[origin]);
    }
    return new Response("not found: " + url, { status: 404 });
  }

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = (init && init.method) || (input && input.method) || "GET";
    networkLog.push({ url, method });
    const response = respond(url, method);
    served.push({ url, method, response });
    return response;
  }

  function createEngine(origin) {
    const engine = new Engine({ originUrl: origin, sandboxWorkerUrl: "/runtime/sandbox-worker.js" });
    engine.onConsent = async () => "allow";
    return engine;
  }

  return {
    links,
    loader,
    networkLog,
    served,
    createEngine,
    linksFor(origin) {
      return links[origin];
    },
    urlsFor(origin) {
      return networkLog.filter((entry) => entry.url.startsWith(origin));
    },
  };
}
