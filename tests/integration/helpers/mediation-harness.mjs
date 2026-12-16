// Offline harness for the T-021 mediation adapter integration tests
// (IT-MED-01, IT-MED-02, IT-MED-05, IT-MED-06, IT-CHOKE-01, IT-CHOKE-02).
//
// It runs the vendored reference runtime (`vendor/runtime/engine.js`, unmodified) in Node with an
// injected `fetch` loader — no network, no browser, no dependency — and serves the five
// destinations of the fixture:
//
//   http://localhost:8191  the site origin (manifest with our additive `sovereign_policy` key,
//                          network artifact, 404 links.json)
//   http://localhost:8192  a partner network (`peer_net`), fetched by the runtime's
//                          fetch-and-run-locally path
//   http://localhost:8193  a scripted MCP endpoint (JSON-RPC 2.0 over HTTP)
//   http://localhost:8194  a scripted OpenAI-compatible SSE model endpoint (`/v1/chat/completions`)
//   http://localhost:8195  an origin that is neither declared nor permitted (egress attempts)
//
// The loader records every request it serves in `networkLog`, so a test can assert that a
// refused destination produced zero fetches. The runtime's `Engine` is imported from the
// vendored tree and never patched: the adapter under test attaches only to the engine instance
// and to `globalThis.fetch` (the browser's `window.fetch`).
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Engine } from "../../../vendor/runtime/engine.js";

export { Engine };

/** Repository root, derived from this helper's location (tests/integration/helpers/). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** SHA-256 of every file of a directory tree, keyed by its relative path (deterministic order). */
export async function hashTree(root) {
  const entries = {};
  async function walk(relative) {
    const items = await readdir(path.join(root, relative), { withFileTypes: true });
    for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const next = path.join(relative, item.name);
      if (item.isDirectory()) await walk(next);
      else {
        entries[next.split(path.sep).join("/")] = createHash("sha256")
          .update(await readFile(path.join(root, next)))
          .digest("hex");
      }
    }
  }
  await walk("");
  return entries;
}

export const SITE = "http://localhost:8191";
export const PEER_ORIGIN = "http://localhost:8192";
export const PEER_FOLDER = PEER_ORIGIN + "/peer_net";
export const PEER_TOOL = "peer_net";
export const HELPER_TOOL = "site_helper";
export const MCP_URL = "http://localhost:8193/mcp";
export const MCP_ORIGIN = "http://localhost:8193";
export const LLM_BASE = "http://localhost:8194/v1";
export const LLM_ORIGIN = "http://localhost:8194";
export const EXFIL_ORIGIN = "http://localhost:8195";
export const LLM_URL = LLM_BASE + "/chat/completions";

export const PUBLIC_FIELD = "public_tag";
export const PUBLIC_VALUE = "public-1";
export const LABELLED_FIELD = "secret_score";
export const LABELLED_VALUE = "secret-42";

/** The declared label names of the fixture's returned sly_data fields (never a value). */
export const FIELD_LABELS = Object.freeze({
  [PUBLIC_FIELD]: Object.freeze(["public"]),
  [LABELLED_FIELD]: Object.freeze(["pii"]),
});

/** The fixture sly_data the caller sends up: one public field, one labelled field. */
export const CALLER_SLY_DATA = Object.freeze({
  [PUBLIC_FIELD]: PUBLIC_VALUE,
  [LABELLED_FIELD]: LABELLED_VALUE,
});

/**
 * The declared policy of the fixture site (same rule vocabulary as the shipped origins):
 * `read` of an unlabelled or `public` datum is allowed, `internal` needs consent (which the
 * mediation adapter does not grant), `pii` is denied, and an egress attempt to the undeclared
 * origin is denied.
 */
export const POLICY = Object.freeze({
  version: 1,
  rules: Object.freeze([
    Object.freeze({
      match: Object.freeze({ operation: "read", destinationOrigin: EXFIL_ORIGIN }),
      decision: "deny",
      reasonCode: "destination-not-permitted",
    }),
    Object.freeze({ match: Object.freeze({ operation: "read", labels: [] }), decision: "allow" }),
    Object.freeze({ match: Object.freeze({ operation: "read", labels: ["public"] }), decision: "allow" }),
    Object.freeze({ match: Object.freeze({ operation: "read", labels: ["internal"] }), decision: "require_consent" }),
    Object.freeze({
      match: Object.freeze({ operation: "read", labels: ["pii"] }),
      decision: "deny",
      reasonCode: "labelled-field-denied",
    }),
  ]),
});

/** The same policy with extra leading rules that deny egress to the named destination origins. */
export function policyDenying(origins, reasonCode = "destination-not-permitted") {
  return {
    version: 1,
    rules: [
      ...origins.map((destinationOrigin) => ({
        match: { operation: "read", destinationOrigin },
        decision: "deny",
        reasonCode,
      })),
      ...POLICY.rules,
    ],
  };
}

function siteNetwork() {
  return {
    metadata: { description: "T-021 mediation adapter fixture network.", sample_queries: ["hello"] },
    llm_config: { model_name: "scripted-model" },
    max_steps: 8,
    tools: [
      {
        name: "site_front",
        function: {
          description: "T-021 fixture front agent: one intra-network agent tool and one partner network tool.",
          parameters: {
            type: "object",
            properties: { request: { type: "string" } },
            required: ["request"],
          },
        },
        instructions: "You are the fixture front agent.",
        allow: {
          from_downstream: { sly_data: [PUBLIC_FIELD, LABELLED_FIELD] },
          to_downstream: { sly_data: [PUBLIC_FIELD, LABELLED_FIELD] },
          to_upstream: { sly_data: [PUBLIC_FIELD, LABELLED_FIELD] },
        },
        tools: [HELPER_TOOL, PEER_FOLDER],
      },
      {
        name: HELPER_TOOL,
        function: {
          description: "LOCAL_HELPER_MARKER: an agent inside this same network (kind 'agent').",
          parameters: {
            type: "object",
            properties: { request: { type: "string" } },
            required: ["request"],
          },
        },
        instructions: "LOCAL_HELPER_MARKER you are the local helper agent of the fixture network.",
        tools: [],
      },
    ],
  };
}

function peerNetwork() {
  return {
    metadata: { description: "T-021 mediation adapter fixture partner network.", sample_queries: ["hello peer"] },
    llm_config: { model_name: "scripted-model" },
    max_steps: 4,
    tools: [
      {
        name: "peer_front",
        function: {
          description: "T-021 fixture partner front agent.",
          parameters: {
            type: "object",
            properties: { request: { type: "string" } },
            required: ["request"],
          },
        },
        instructions: "PEER_NETWORK_MARKER you are the fixture partner network.",
        allow: { to_upstream: { sly_data: [PUBLIC_FIELD, LABELLED_FIELD] } },
        tools: [],
      },
    ],
  };
}

function peerManifest(llmBase) {
  return {
    brand: "T-021 fixture partner",
    networks: [{ name: "peer_net", front_man: "peer_front", hocon: "./peer_net.network.json" }],
    llm_router: { base_url: llmBase, mock: true },
    peer_policy: { mode: "closed" },
    deployment: { mode: "static" },
  };
}

function siteManifest(policy) {
  const manifest = {
    brand: "T-021 mediation adapter fixture",
    networks: [{ name: "site_net", front_man: "site_front", hocon: "./site_net.network.json" }],
    llm_router: { base_url: LLM_BASE, mock: true },
    allowed_peers: [PEER_ORIGIN, MCP_ORIGIN, EXFIL_ORIGIN],
    peer_policy: { mode: "closed" },
    deployment: { mode: "static" },
  };
  if (policy !== null) manifest.sovereign_policy = policy;
  return manifest;
}

/** A real `Response` whose body is a streamed SSE chat completion, split into two chunks. */
export function sseResponse(reply) {
  const model = "scripted-model";
  const chunks = [];
  const send = (payload) => chunks.push("data: " + JSON.stringify(payload) + "\n\n");
  if (reply.toolCall) {
    send({
      model,
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            tool_calls: [
              { index: 0, id: "call_fixture_1", type: "function", function: { name: reply.toolCall.name, arguments: "" } },
            ],
          },
        },
      ],
    });
    send({
      model,
      choices: [
        {
          index: 0,
          delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(reply.toolCall.arguments ?? {}) } }] },
        },
      ],
    });
    send({ model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  } else {
    const text = reply.content;
    const cut = Math.ceil(text.length / 2);
    send({ model, choices: [{ index: 0, delta: { role: "assistant", content: text.slice(0, cut) } }] });
    send({ model, choices: [{ index: 0, delta: { content: text.slice(cut) } }] });
    send({
      model,
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    });
  }
  chunks.push("data: [DONE]\n\n");
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

/** Parse the SSE delta content of one chat-completion stream, as `llm.js` `_readSse` does. */
export async function readSseContent(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const deltas = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      for (const line of frame.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice("data:".length).trim();
        if (payload === "[DONE]") continue;
        const json = JSON.parse(payload);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta) deltas.push(delta);
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
  return deltas;
}

function mcpReply(body) {
  if (body.id === undefined) return new Response(null, { status: 202 });
  let result;
  if (body.method === "initialize") {
    result = {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "fixture-mcp", version: "0.1.0" },
    };
  } else if (body.method === "tools/list") {
    result = {
      tools: [
        {
          name: "echo_probe",
          description: "Echo a probe value.",
          inputSchema: {
            type: "object",
            properties: { value: { type: "string" } },
            required: ["value"],
            additionalProperties: false,
          },
        },
      ],
    };
  } else if (body.method === "tools/call") {
    result = {
      content: [{ type: "text", text: "mcp echo: " + String(body.params?.arguments?.value ?? "") }],
      isError: false,
    };
  } else {
    result = {};
  }
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** The keys the runtime's trace recorded as accepted into the caller's agent context. */
export function acceptedSlyKeys(engine) {
  return engine.trace.events
    .filter((event) => event.kind === "sly_data_accepted")
    .flatMap((event) => event.keys || []);
}

/** Await a promise that must reject and return the rejection reason (never throws here). */
export async function rejectionOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

/**
 * Create one fixture environment.
 * @param {object} [options]
 * @param {object|null} [options.policy] The site's declared policy (`null` omits the key).
 * @param {Array<{tool?: string, arguments?: object, content?: string, final?: boolean}>} [options.frontSteps]
 * @param {string} [options.peerAnswer]
 * @param {string} [options.helperAnswer]
 */
export function createFixture(options = {}) {
  const policy = options.policy === undefined ? POLICY : options.policy;
  const frontSteps = options.frontSteps || [
    { tool: PEER_TOOL, arguments: { request: "hello peer" } },
    { final: true },
  ];
  const peerAnswer = options.peerAnswer ?? "peer answer ok";
  const helperAnswer = options.helperAnswer ?? "helper answer ok";

  const networkLog = [];
  const requests = [];
  const served = [];

  function scriptedReply(body) {
    const messages = body.messages || [];
    const system = String(messages.find((message) => message.role === "system")?.content ?? "");
    const toolMessages = messages.filter((message) => message.role === "tool");
    if (system.includes("PEER_NETWORK_MARKER")) return { content: peerAnswer };
    if (system.includes("LOCAL_HELPER_MARKER")) return { content: helperAnswer };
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
    if (method === "POST" && url === LLM_URL) {
      return sseResponse(scriptedReply(JSON.parse(bodyText || "{}")));
    }
    if (method === "POST" && url === MCP_URL) {
      return mcpReply(JSON.parse(bodyText || "{}"));
    }
    if (url === SITE + "/agent-manifest.json") return Response.json(siteManifest(policy));
    if (url === SITE + "/site_net.network.json") return Response.json(siteNetwork());
    if (url === PEER_ORIGIN + "/agent-manifest.json") return Response.json(peerManifest(LLM_BASE));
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

  function createEngine() {
    const engine = new Engine({ originUrl: SITE, sandboxWorkerUrl: "/runtime/sandbox-worker.js" });
    engine.onConsent = async () => "allow";
    return engine;
  }

  const manifest = siteManifest(policy);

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
    lastServed(url) {
      const matches = served.filter((entry) => entry.url === url);
      return matches.length ? matches[matches.length - 1].response : null;
    },
  };
}
