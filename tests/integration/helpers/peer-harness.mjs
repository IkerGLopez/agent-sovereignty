// Offline harness for the T-033 three-origin peer tests (IT-PEER-01, IT-PEER-02 and the
// fixed A→B→C chain). It serves the *shipped* scenario artifacts (`agent-manifest.json`,
// `<network>.network.json`, `links.json`) from disk through an injected fetch loader, with a
// scripted SSE model behind the declared router URL. No network, no browser, no dependency.
//
// The manifests and links are never rewritten on disk; a test may pass `manifestOverrides` or
// `linksOverrides` to serve a modified copy for a single fixture while the rest stays the
// repository's real artifacts.
import { readFile } from "node:fs/promises";
import path from "node:path";

import { Engine, ROOT, rejectionOf, sseResponse } from "./mediation-harness.mjs";

export { Engine, ROOT, rejectionOf };

export const ORIGIN_A = "https://agent-sovereignty-origin-a.pages.dev";
export const ORIGIN_B = "https://agent-sovereignty-origin-b.pages.dev";
export const ORIGIN_C = "https://agent-sovereignty-origin-c.pages.dev";

export const NETWORK_A = "sovereign_wallet";
export const NETWORK_B = "relocation_service";
export const NETWORK_C = "transport_company";

export const LLM_URL = "https://api.otari.ai/api/v1/chat/completions";

const ORIGIN_INFO = Object.freeze({
  [ORIGIN_A]: { dir: "origin-a", network: NETWORK_A },
  [ORIGIN_B]: { dir: "origin-b", network: NETWORK_B },
  [ORIGIN_C]: { dir: "origin-c", network: NETWORK_C },
});

async function readJsonFile(...parts) {
  return JSON.parse(await readFile(path.join(ROOT, ...parts), "utf8"));
}

/** Load every shipped artifact the three-origin path uses (read-only). */
export async function loadScenarioArtifacts() {
  const origins = {};
  for (const [origin, info] of Object.entries(ORIGIN_INFO)) {
    origins[origin] = {
      manifest: await readJsonFile("scenario", info.dir, "agent-manifest.json"),
      network: await readJsonFile("scenario", info.dir, `${info.network}.network.json`),
      links: await readJsonFile("scenario", info.dir, "links.json"),
    };
  }
  return {
    origins,
    fixtures: {
      manifest: await readJsonFile("scenario", "fixtures", "manifest.json"),
      wallet: await readJsonFile("scenario", "fixtures", "origin-a-wallet.json"),
      relocation: await readJsonFile("scenario", "fixtures", "origin-b-relocation.json"),
      transport: await readJsonFile("scenario", "fixtures", "origin-c-transport.json"),
      policyDeclarations: await readJsonFile("scenario", "fixtures", "policy-declarations.json"),
    },
  };
}

function markerOf(manifest) {
  // The interpolated site_name of the shipped front-agent instructions.
  return String(manifest.brand || "");
}

/**
 * Create one fixture serving the three shipped origins and a scripted SSE model.
 * @param {object} [options]
 * @param {object} [options.artifacts] Preloaded `loadScenarioArtifacts()` result.
 * @param {Record<string, object>} [options.manifestOverrides] Per-origin manifest copy overrides.
 * @param {Record<string, object>} [options.linksOverrides] Per-origin links copy overrides.
 * @param {Record<string, Array<object>>} [options.stepsByOrigin] Scripted front steps per origin.
 * @param {Array<object>} [options.stepsA]
 */
export async function createPeerFixture(options = {}) {
  const artifacts = options.artifacts ?? (await loadScenarioArtifacts());
  const manifestOverrides = options.manifestOverrides ?? {};
  const linksOverrides = options.linksOverrides ?? {};
  const stepsByOrigin = options.stepsByOrigin ?? {};
  const stepsA = options.stepsA ?? [
    { tool: "relocation", arguments: { request: "Please quote a relocation visit." } },
    { final: true },
  ];
  const steps = {
    [ORIGIN_A]: stepsA,
    [ORIGIN_B]: stepsByOrigin[ORIGIN_B] ?? [{ final: true }],
    [ORIGIN_C]: stepsByOrigin[ORIGIN_C] ?? [{ final: true }],
  };
  const networkLog = [];
  const requests = [];

  function artifactFor(origin, file) {
    if (file === "agent-manifest.json") {
      return manifestOverrides[origin] ?? artifacts.origins[origin].manifest;
    }
    if (file === "links.json") return linksOverrides[origin] ?? artifacts.origins[origin].links;
    const info = ORIGIN_INFO[origin];
    if (file === info.network + ".network.json") {
      return manifestOverrides[origin]?.networkOverride ?? artifacts.origins[origin].network;
    }
    return null;
  }

  function scriptedReply(body) {
    const messages = body.messages || [];
    const system = String(messages.find((message) => message.role === "system")?.content ?? "");
    let origin = ORIGIN_A;
    if (/Relocation Service/.test(system) && !/Sovereign Wallet/.test(system)) origin = ORIGIN_B;
    else if (/Transport Company/.test(system)) origin = ORIGIN_C;
    const frontSteps = steps[origin] || [{ final: true }];
    const toolMessages = messages.filter((message) => message.role === "tool");
    const step = frontSteps[toolMessages.length];
    if (!step) return { content: "front steps exhausted" };
    if (step.tool) return { toolCall: { name: step.tool, arguments: step.arguments ?? {} } };
    if (step.final) {
      const last = toolMessages.length ? String(toolMessages[toolMessages.length - 1].content) : "";
      return { content: (step.prefix ?? "final: ") + last.slice(0, step.limit ?? 400) };
    }
    return { content: step.content ?? "" };
  }

  function respond(url, method, bodyText) {
    if (method === "POST" && url === LLM_URL) {
      return sseResponse(scriptedReply(JSON.parse(bodyText || "{}")));
    }
    for (const origin of Object.keys(ORIGIN_INFO)) {
      if (!url.startsWith(origin + "/")) continue;
      const file = url.slice((origin + "/").length);
      const selected = artifactFor(origin, file);
      if (selected) return Response.json(selected);
    }
    return new Response("not found: " + url, { status: 404 });
  }

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = ((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const bodyText = init && typeof init.body === "string" ? init.body : null;
    networkLog.push({ url, method });
    requests.push({ url, method, bodyText });
    return respond(url, method, bodyText);
  }

  function createEngine(origin = ORIGIN_A) {
    const engine = new Engine({
      originUrl: origin,
      sandboxWorkerUrl: "/runtime/sandbox-worker.js",
      byokKey: "fixture-byok-key",
    });
    return engine;
  }

  return {
    artifacts,
    loader,
    networkLog,
    requests,
    createEngine,
    manifestOf(origin) {
      return manifestOverrides[origin] ?? artifacts.origins[origin].manifest;
    },
    linksOf(origin) {
      return linksOverrides[origin] ?? artifacts.origins[origin].links;
    },
    networkOf(origin) {
      return manifestOverrides[origin]?.networkOverride ?? artifacts.origins[origin].network;
    },
    urlsFor(origin) {
      return networkLog.filter((entry) => entry.url.startsWith(origin));
    },
    traceNotes(engine, kind) {
      return engine.trace.events.filter((event) => event.phase === "note" && event.kind === kind);
    },
  };
}

export const FIELD_LABELS_A = Object.freeze({
  full_name: Object.freeze(["pii"]),
  date_of_birth: Object.freeze(["pii"]),
  email: Object.freeze(["pii"]),
  phone: Object.freeze(["pii"]),
  current_address: Object.freeze(["pii"]),
  destination_address: Object.freeze(["pii"]),
  identity_document_id: Object.freeze(["pii"]),
  household_income: Object.freeze(["pii"]),
  move_date: Object.freeze(["internal"]),
  household_size: Object.freeze(["internal"]),
  service_tier: Object.freeze(["public"]),
  destination_city: Object.freeze(["public"]),
});
