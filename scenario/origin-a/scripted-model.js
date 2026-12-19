// scenario/origin-a/scripted-model.js — the deterministic scripted model path of the scenario
// (spec S7 / T-034; plan R17: with the daily cap reached no provider call is made and the
// deterministic scripted path serves the turn). It is a local fixture model: it makes no network
// call, holds no provider key and carries no protected value. The same input always produces the
// same output (three-origin turn: A asks B, B asks C, C answers).
//
// It is only used by the client-side inference wiring when the publisher-funded proxy refuses
// fail-closed (budget-unavailable, a cap reached, provider unavailable, ...), so the browser E2E
// never depends on the live provider.

export const SCRIPTED_MODEL_NAME = Object.freeze("claude-haiku-5-5");

function systemTextOf(messages) {
  if (!Array.isArray(messages)) return "";
  return messages
    .filter((message) => message && message.role === "system")
    .map((message) => String(message.content ?? ""))
    .join("\n");
}

function hasToolResult(messages) {
  return Array.isArray(messages) && messages.some((message) => message && message.role === "tool");
}

function toolNamesOf(tools) {
  if (!Array.isArray(tools)) return [];
  return tools
    .map((tool) => tool && tool.function && tool.function.name)
    .filter((name) => typeof name === "string" && name.length > 0);
}

function toolCallReply(name, request) {
  return {
    content: "",
    toolCalls: [
      {
        id: "call_scripted_" + name,
        type: "function",
        function: { name, arguments: JSON.stringify({ request }) },
      },
    ],
    finishReason: "tool_calls",
    usage: null,
    model: SCRIPTED_MODEL_NAME,
  };
}

function contentReply(content) {
  return {
    content,
    toolCalls: [],
    finishReason: "stop",
    usage: null,
    model: SCRIPTED_MODEL_NAME,
  };
}

/**
 * Deterministic scripted reply for one chat-completion request body.
 * @param {{messages?: Array<object>, tools?: Array<object>}} body
 * @returns {{content: string, toolCalls: Array<object>, finishReason: string, usage: null, model: string}}
 */
export function scriptedReply(body) {
  const messages = body && Array.isArray(body.messages) ? body.messages : [];
  const tools = toolNamesOf(body && body.tools);
  const system = systemTextOf(messages);
  const called = hasToolResult(messages);

  if (/Transport Company/i.test(system)) {
    return contentReply("Transport quote available: van move.");
  }
  if (/Relocation Service/i.test(system)) {
    if (!called && tools.includes("transport")) {
      return toolCallReply("transport", "Quote transport for the relocation visit.");
    }
    return contentReply("Relocation quote obtained from the transport peer.");
  }
  if (/Sovereign Wallet/i.test(system)) {
    if (!called && tools.includes("relocation")) {
      return toolCallReply("relocation", "Please quote a relocation visit.");
    }
    return contentReply("Relocation quote ready.");
  }
  if (!called && tools.length > 0) {
    return toolCallReply(tools[0], "Serve the request.");
  }
  return contentReply("No further tool calls are needed.");
}

/** Encode one scripted reply as the OpenAI-compatible SSE stream the runtime's LlmClient reads. */
export function scriptedSseResponse(body) {
  const reply = scriptedReply(body);
  const model = SCRIPTED_MODEL_NAME;
  const chunks = [];
  if (reply.toolCalls.length > 0) {
    for (const [index, call] of reply.toolCalls.entries()) {
      chunks.push({
        model,
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [
                {
                  index,
                  id: call.id,
                  type: "function",
                  function: { name: call.function.name, arguments: call.function.arguments },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      });
    }
  } else {
    chunks.push({
      model,
      choices: [
        {
          index: 0,
          delta: { role: "assistant", content: reply.content },
          finish_reason: "stop",
        },
      ],
    });
  }
  const text = chunks.map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n").join("") + "data: [DONE]\n\n";
  return new Response(text, {
    status: 200,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
}
