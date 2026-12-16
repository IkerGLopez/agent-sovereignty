// Offline harness for the T-022 consent adapter integration tests (IT-MED-03, IT-MED-04).
//
// It reuses tests/integration/helpers/mediation-harness.mjs (the same vendored, unmodified
// `Engine`, the same readable-SSE `Response` fixture, the same policy fixture and the same
// injected fetch-loader technique) and adds only what the consent probes need:
//
//   - a site manifest that declares website actions (`actions.agentTools`) and a site network
//     with no toolbox agent, so the runtime offers every allowed action to the front agent as
//     `website_<name>` (runner.js `buildToolTable`);
//   - a `createEngine()` that attaches the three visitor hooks exactly as `ui.js` `mountApp`
//     writes them (`engine.onConsent`, `engine.onActionConfirm`, `engine.onLinkRequired`), which
//     is the surface the consent adapter replaces after mounting;
//   - `withSiteLocation()`: the runtime's local action-module loader compares the site origin
//     against `location.origin`, which Node does not define, so the test sets it for the turn.
//
// No runtime file is edited; the loader records every request in `networkLog` so a test can
// assert that a refused contact produced zero fetches.
import {
  EXFIL_ORIGIN,
  FIELD_LABELS,
  LLM_BASE,
  LLM_ORIGIN,
  LLM_URL,
  PEER_FOLDER,
  PEER_ORIGIN,
  POLICY,
  SITE,
  Engine,
  rejectionOf,
  sseResponse,
} from "./mediation-harness.mjs";

export {
  EXFIL_ORIGIN,
  FIELD_LABELS,
  LLM_ORIGIN,
  PEER_FOLDER,
  PEER_ORIGIN,
  POLICY,
  SITE,
  Engine,
  rejectionOf,
  sseResponse,
};

export const PEER_TOOL = "peer_net";

const SITE_FRONT_MARKER = "T022_SITE_FRONT";
const PEER_FRONT_MARKER = "T022_PEER_FRONT";

/** The destination origins the fixture's policy allows the page to reach (site + model). */
export const SITE_DESTINATIONS = Object.freeze([
  Object.freeze({ destinationOrigin: SITE, action: "resolve-top", purpose: "compose" }),
  Object.freeze({ destinationOrigin: LLM_ORIGIN, action: "infer", purpose: "compose" }),
]);

function siteNetwork() {
  return {
    metadata: { description: "T-022 consent adapter fixture network.", sample_queries: ["hello"] },
    llm_config: { model_name: "scripted-model" },
    max_steps: 12,
    tools: [
      {
        name: "site_front",
        function: {
          description: "T-022 consent fixture front agent.",
          parameters: {
            type: "object",
            properties: { request: { type: "string" } },
            required: ["request"],
          },
        },
        instructions: `${SITE_FRONT_MARKER} you are the consent fixture front agent.`,
        allow: {
          from_downstream: { sly_data: [] },
          to_downstream: { sly_data: [] },
          to_upstream: { sly_data: [] },
        },
        tools: [PEER_FOLDER],
      },
    ],
  };
}

function peerNetwork() {
  return {
    metadata: { description: "T-022 consent adapter fixture partner network.", sample_queries: ["hello peer"] },
    llm_config: { model_name: "scripted-model" },
    max_steps: 4,
    tools: [
      {
        name: "peer_front",
        function: {
          description: "T-022 consent fixture partner front agent.",
          parameters: {
            type: "object",
            properties: { request: { type: "string" } },
            required: ["request"],
          },
        },
        instructions: `${PEER_FRONT_MARKER} you are the consent fixture partner agent.`,
        allow: { to_upstream: { sly_data: [] } },
        tools: [],
      },
    ],
  };
}

function peerManifest() {
  return {
    brand: "T-022 consent fixture partner",
    networks: [{ name: "peer_net", front_man: "peer_front", hocon: "./peer_net.network.json" }],
    llm_router: { base_url: LLM_BASE, mock: true },
    peer_policy: { mode: "closed" },
    deployment: { mode: "static" },
  };
}

function siteManifest({ policy, agentTools }) {
  return {
    brand: "T-022 consent adapter fixture",
    networks: [{ name: "site_net", front_man: "site_front", hocon: "./site_net.network.json" }],
    llm_router: { base_url: LLM_BASE, mock: true },
    allowed_peers: [PEER_ORIGIN, EXFIL_ORIGIN],
    peer_policy: { mode: "closed" },
    deployment: { mode: "static" },
    ...(agentTools.length ? { actions: { version: 1, agentTools } } : {}),
    sovereign_policy: policy,
  };
}

/**
 * Create one consent fixture.
 * @param {object} [options]
 * @param {Array<{name: string, description: string, effect: string, inputSchema: object,
 *   availability?: string, execute: Function}>} [options.actions] Website actions registered on
 *   every engine this fixture creates (scope: the site network, `availability: "local-only"`).
 * @param {Array<{tool?: string, arguments?: object, content?: string, final?: boolean}>} [options.frontSteps]
 * @param {object} [options.policy] The site's declared policy.
 * @param {string} [options.peerAnswer]
 */
export function createConsentFixture(options = {}) {
  const policy = options.policy === undefined ? POLICY : options.policy;
  const actions = options.actions || [];
  const frontSteps = options.frontSteps || [{ final: true }];
  const peerAnswer = options.peerAnswer ?? "peer answer ok";

  const networkLog = [];
  const requests = [];
  const served = [];
  const manifest = siteManifest({ policy, agentTools: actions.map((action) => action.name) });

  function scriptedReply(body) {
    const messages = body.messages || [];
    const system = String(messages.find((message) => message.role === "system")?.content ?? "");
    if (system.includes(PEER_FRONT_MARKER)) return { content: peerAnswer };
    if (!system.includes(SITE_FRONT_MARKER)) return { content: "unscripted agent" };
    const toolMessages = messages.filter((message) => message.role === "tool");
    const step = frontSteps[toolMessages.length];
    if (!step) return { content: "front steps exhausted" };
    if (step.tool) return { toolCall: { name: step.tool, arguments: step.arguments ?? {} } };
    if (step.final) {
      const last = toolMessages.length ? String(toolMessages[toolMessages.length - 1].content) : "";
      return { content: "final: " + last.slice(0, 200) };
    }
    return { content: step.content ?? "" };
  }

  function respond(url, method, bodyText) {
    if (method === "POST" && url === LLM_URL) return sseResponse(scriptedReply(JSON.parse(bodyText || "{}")));
    if (url === SITE + "/agent-manifest.json") return Response.json(manifest);
    if (url === SITE + "/site_net.network.json") return Response.json(siteNetwork());
    if (url === PEER_ORIGIN + "/agent-manifest.json") return Response.json(peerManifest());
    if (url === PEER_ORIGIN + "/peer_net.network.json") return Response.json(peerNetwork());
    if (url.endsWith("/links.json")) return new Response("not found", { status: 404 });
    return new Response("not found: " + url, { status: 404 });
  }

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = (init && init.method) || (input && input.method) || "GET";
    const bodyText = init && typeof init.body === "string" ? init.body : null;
    networkLog.push({ url, method });
    requests.push({ url, method, bodyText });
    const response = respond(url, method, bodyText);
    served.push({ url, method, response });
    return response;
  }

  /**
   * A fresh engine. `mountHooks: true` attaches the three visitor hooks exactly as `mountApp`
   * writes them; `mountHooks: false` leaves `onConsent`/`onLinkRequired` unset and the runtime's
   * own `onActionConfirm` default in place (a headless page).
   */
  function createEngine({ mountHooks = true } = {}) {
    const engine = new Engine({ originUrl: SITE, sandboxWorkerUrl: "/runtime/sandbox-worker.js" });
    if (mountHooks) {
      engine.onConsent = async () => "allow";
      engine.onActionConfirm = async () => true;
      engine.onLinkRequired = async () => null;
    }
    for (const action of actions) {
      engine.actions.register(
        { base: SITE, network: "site_net" },
        {
          name: action.name,
          description: action.description,
          effect: action.effect,
          availability: action.availability || "local-only",
          inputSchema: action.inputSchema,
        },
        action.execute,
      );
    }
    return engine;
  }

  return {
    policy,
    manifest,
    loader,
    networkLog,
    requests,
    served,
    createEngine,
    urlsFor(origin) {
      return networkLog.filter((entry) => entry.url.startsWith(origin));
    },
    traceNotes(engine, kind) {
      return engine.trace.events.filter((event) => event.phase === "note" && event.kind === kind);
    },
  };
}

/**
 * Define `globalThis.location` at the site origin for the duration of a test (the runtime's
 * local action-module loader reads `location.origin`), and return the function that restores the
 * previous state.
 */
export function withSiteLocation() {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "location");
  globalThis.location = { origin: SITE, href: SITE + "/" };
  return () => {
    if (previous) Object.defineProperty(globalThis, "location", previous);
    else delete globalThis.location;
  };
}
