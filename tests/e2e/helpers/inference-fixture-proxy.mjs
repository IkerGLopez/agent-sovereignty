// Offline fixture server for the T-034 browser E2E flows (tests/e2e/t-034-end-to-end.test.mjs).
//
// It stands in for origin B's deployed publisher-funded inference proxy at a loopback origin so
// the browser E2E never depends on the live provider (D1 is not bound live yet: the chat route
// refuses fail-closed `budget-unavailable`). The page issues POST /api/inference/session on page
// load and the deterministic scripted path then serves the turn; this server records every
// request/header so the test can assert no API key or Authorization header reached the router.
import { createServer } from "node:http";

export const FIXTURE_SESSION_TOKEN = "v1.dGVzdC1zZXNzaW9u.c2lnbmF0dXJl";

function corsHeaders(origin = "*") {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, x-inference-session",
    "Access-Control-Max-Age": "0",
    "Cache-Control": "no-store",
  };
}

function json(res, status, body) {
  res.writeHead(status, {
    ...corsHeaders(),
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(body));
}

/**
 * Serve a minimal inference-proxy contract fixture on an ephemeral loopback port:
 *   POST /api/inference/session           -> 200 with a signed-looking fixture token
 *   POST /api/inference/chat/completions  -> 503 budget-unavailable (D1 unbound, fail-closed)
 * Every request (including OPTIONS preflights) is recorded in `requests`.
 */
export async function serveInferenceFixtureProxy(options = {}) {
  const token = options.token || FIXTURE_SESSION_TOKEN;
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const url = new URL(req.url, "http://127.0.0.1");
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push({
        method: req.method,
        path: url.pathname,
        headers: { ...req.headers },
        body,
      });
      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders());
        res.end();
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/inference/session") {
        json(res, 200, {
          ok: true,
          token,
          expires_at: new Date(Date.now() + 900_000).toISOString(),
          ttl_seconds: 900,
          caps: { max_input_tokens: 16000, max_output_tokens: 400, max_turns: 8, max_tool_calls: 6 },
          models: { primary: "claude-haiku-5-5", fallback: "gpt-6-luna" },
        });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/inference/chat/completions") {
        json(res, 503, { ok: false, decision: "deny", reasonCode: "budget-unavailable" });
        return;
      }
      json(res, 404, { ok: false, decision: "deny", reasonCode: "not-found" });
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  return {
    origin,
    baseUrl: `${origin}/api/inference`,
    token,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}
