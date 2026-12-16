// Offline harness for the T-027 concurrency integration test (IT-MED-07, spec S8).
//
// It reuses tests/integration/helpers/mediation-harness.mjs unmodified (`createFixture`, the
// vendored `Engine`, the fixture origins and the injected fetch loader) and adds only what the
// concurrency probes need:
//
//   - `log`: every request the wrapper actually issued, with the `redirect` mode it asked for and
//     its body text — the evidence that at most one effect left the engine for one capability;
//   - `gateUrls`: URLs whose answer is held on a deferred promise until the test calls
//     `release(url)`, so a mediated operation can be kept genuinely in flight while a parallel
//     contender, a revocation or a policy change arrives;
//   - `parallelToolCalls`: script an assistant message that requests several tool calls at once,
//     so the runtime's own `executeToolCalls` dispatch runs with `maxConcurrency: 4` inside the
//     90 s composition deadline (runner.js:388-431, engine.js:592-596).
//
// No runtime module is edited and no network is used.
import { LLM_URL, createFixture } from "./mediation-harness.mjs";

export {
  CALLER_SLY_DATA,
  EXFIL_ORIGIN,
  FIELD_LABELS,
  HELPER_TOOL,
  LABELLED_FIELD,
  LABELLED_VALUE,
  LLM_BASE,
  LLM_ORIGIN,
  LLM_URL,
  MCP_ORIGIN,
  MCP_URL,
  PEER_FOLDER,
  PEER_ORIGIN,
  PEER_TOOL,
  POLICY,
  PUBLIC_FIELD,
  PUBLIC_VALUE,
  SITE,
  policyDenying,
  rejectionOf,
} from "./mediation-harness.mjs";

/** A streamed SSE chat completion that requests every call of one assistant message at once. */
export function sseParallelToolCalls(calls) {
  const model = "scripted-model";
  const chunks = [];
  const send = (payload) => chunks.push("data: " + JSON.stringify(payload) + "\n\n");
  send({
    model,
    choices: [
      {
        index: 0,
        delta: {
          role: "assistant",
          tool_calls: calls.map((call, index) => ({
            index,
            id: `call_fixture_${index + 1}`,
            type: "function",
            function: { name: call.name, arguments: "" },
          })),
        },
      },
    ],
  });
  send({
    model,
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: calls.map((call, index) => ({
            index,
            function: { arguments: JSON.stringify(call.arguments ?? {}) },
          })),
        },
      },
    ],
  });
  send({ model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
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

function deferred() {
  let resolve;
  const promise = new Promise((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/**
 * Create one concurrency fixture.
 * @param {object} [options]
 * @param {object|null} [options.policy] The site's declared policy.
 * @param {Array<object>} [options.frontSteps] The base fixture's scripted front steps.
 * @param {Array<{name: string, arguments?: object}>|null} [options.parallelToolCalls] One
 *   assistant message requesting every one of these tool calls at once.
 * @param {string[]} [options.gateUrls] URLs whose answer is held until `release(url)` is called.
 */
export function createConcurrencyFixture({ policy, frontSteps, parallelToolCalls = null, gateUrls = [] } = {}) {
  const base = createFixture({ policy, frontSteps });
  const log = [];
  const gates = new Map();
  for (const url of gateUrls) gates.set(url, deferred());
  let parallelServed = false;

  async function loader(input, init) {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw).href;
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const bodyText = init && typeof init.body === "string" ? init.body : null;
    const redirect = init && init.redirect !== undefined ? init.redirect : null;
    log.push({ url, method, redirect, bodyText });

    if (parallelToolCalls && !parallelServed && url === LLM_URL && method === "POST") {
      const body = JSON.parse(bodyText || "{}");
      const messages = body.messages || [];
      const system = String(messages.find((message) => message.role === "system")?.content ?? "");
      const toolMessages = messages.filter((message) => message.role === "tool");
      if (toolMessages.length === 0 && system.includes("You are the fixture front agent.")) {
        parallelServed = true;
        return sseParallelToolCalls(parallelToolCalls);
      }
    }

    const gate = gates.get(url);
    if (gate) await gate.promise;
    return base.loader(input, init);
  }

  return {
    ...base,
    loader,
    log,
    release(url) {
      const gate = gates.get(url);
      if (!gate) throw new Error(`no pending gate for ${url}`);
      gates.delete(url);
      gate.resolve();
    },
    get parallelServed() {
      return parallelServed;
    },
  };
}
