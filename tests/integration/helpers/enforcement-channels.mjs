// Offline fixture for the IT-MED-09 coded-tool sandbox channel row (spec S7 / T-026).
//
// It reuses tests/integration/helpers/mediation-harness.mjs unmodified (`Engine`, the fixture
// policy, the readable SSE `Response` fixture, the site/LLM origins) and adds a site network
// whose front agent lists one coded tool (`class: "CodedProbe"`), plus a manifest that declares
// the coded-tool bundle URL the runtime resolves for `engine.sandbox.invoke`.
//
// In Node there is no browser Worker, so the probe replaces the reachable `engine.sandbox.invoke`
// instance surface with a recorder: that is exactly the entry the runtime's coded-tool path calls
// (runner.js `if (entry.kind === "coded")`), so the probe observes what crosses into the sandbox.
// No runtime module is edited and no network is used.
import {
  FIELD_LABELS,
  LLM_BASE,
  LLM_ORIGIN,
  LLM_URL,
  POLICY,
  PUBLIC_FIELD,
  SITE,
  Engine,
  rejectionOf,
  sseResponse,
} from "./mediation-harness.mjs";

export { FIELD_LABELS, LLM_ORIGIN, LLM_URL, POLICY, PUBLIC_FIELD, SITE, rejectionOf };

/** The coded tool name the fixture's network lists. */
export const CODED_TOOL = "coded_probe";

/** Create the coded-tool fixture: manifest, network, recording loader and engine factory. */
export function createCodedToolFixture() {
  const manifest = {
    brand: "T-026 coded-tool fixture",
    networks: [{ name: "site_net", front_man: "site_front", hocon: "./site_net.network.json" }],
    llm_router: { base_url: LLM_BASE, mock: true },
    allowed_peers: [],
    peer_policy: { mode: "closed" },
    deployment: { mode: "static" },
    coded_tools: { bundle: "./coded_tools.js" },
    sovereign_policy: POLICY,
  };
  const network = {
    metadata: { description: "T-026 coded-tool fixture network.", sample_queries: ["hello"] },
    llm_config: { model_name: "scripted-model" },
    max_steps: 4,
    tools: [
      {
        name: "site_front",
        function: {
          description: "T-026 coded-tool fixture front agent.",
          parameters: { type: "object", properties: { request: { type: "string" } }, required: ["request"] },
        },
        instructions: "T026_CODED_FIXTURE you are the coded-tool fixture front agent.",
        allow: {
          from_downstream: { sly_data: [PUBLIC_FIELD] },
          to_downstream: { sly_data: [PUBLIC_FIELD] },
          to_upstream: { sly_data: [PUBLIC_FIELD] },
        },
        tools: [CODED_TOOL],
      },
      {
        name: CODED_TOOL,
        class: "CodedProbe",
        function: {
          description: "T-026 coded-tool fixture coded tool.",
          parameters: { type: "object", properties: { probe: { type: "string" } }, required: ["probe"] },
        },
        allow: { to_downstream: { sly_data: [PUBLIC_FIELD] } },
      },
    ],
  };

  const networkLog = [];
  const requests = [];

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const bodyText = init && typeof init.body === "string" ? init.body : null;
    networkLog.push({ url, method });
    requests.push({ url, method, bodyText });
    if (method === "POST" && url === LLM_URL) {
      const body = JSON.parse(bodyText || "{}");
      const toolMessages = (body.messages || []).filter((message) => message.role === "tool");
      if (toolMessages.length === 0) {
        return sseResponse({ toolCall: { name: CODED_TOOL, arguments: { probe: "fixture" } } });
      }
      return sseResponse({ content: "final: " + String(toolMessages[toolMessages.length - 1].content).slice(0, 200) });
    }
    if (url === SITE + "/agent-manifest.json") return Response.json(manifest);
    if (url === SITE + "/site_net.network.json") return Response.json(network);
    return new Response("not found: " + url, { status: 404 });
  }

  function createEngine() {
    const engine = new Engine({ originUrl: SITE, sandboxWorkerUrl: "/runtime/sandbox-worker.js" });
    engine.onConsent = async () => "allow";
    return engine;
  }

  return { manifest, network, loader, networkLog, requests, createEngine };
}
