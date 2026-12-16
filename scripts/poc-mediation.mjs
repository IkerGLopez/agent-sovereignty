#!/usr/bin/env node
// T-004 mediation proof-of-concept runner (plan 6.4.11 probes P-1..P-5; gate G0 evidence).
//
// Usage:
//   node scripts/poc-mediation.mjs --browser <browser-executable> [--timeout <seconds>]
//
// Serves the PoC fixtures and scripted stand-ins on loopback ports:
//   8191  tests/poc/fixtures/site   the page, its manifest, network and actions (CORS *)
//   8192  tests/poc/fixtures/peer   the partner network fixture (CORS *)
//   8193  /mcp                      scripted MCP server (JSON-RPC 2.0 over HTTP)
//   8194  /v1/chat/completions      scripted OpenAI-compatible SSE model endpoint
//         /__poc-result             receives the probe page's JSON report
// Launches the browser headless on http://localhost:8191/, prints the probe report and the
// runtime tree checksum diff, and exits 0 only when every probe check passed and the diff
// is empty.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = path.join(ROOT, "tests", "poc", "fixtures");
const PORTS = { site: 8191, peer: 8192, mcp: 8193, model: 8194 };
const MIME = new Map([
  [".json", "application/json"],
  [".js", "text/javascript"],
  [".mjs", "text/javascript"],
  [".html", "text/html"],
  [".css", "text/css"],
]);

function usage() {
  console.log("Usage: node scripts/poc-mediation.mjs --browser <browser-executable> [--timeout <seconds>]");
}

function parseArgs(argv) {
  const options = { browser: null, timeout: 90 };
  while (argv.length) {
    const arg = argv.shift();
    if (arg === "--browser") options.browser = argv.shift();
    else if (arg === "--timeout") options.timeout = Number(argv.shift());
    else {
      usage();
      process.exit(2);
    }
  }
  if (!options.browser || !Number.isFinite(options.timeout) || options.timeout <= 0) {
    usage();
    process.exit(2);
  }
  return options;
}

function isWsl() {
  if (process.platform !== "linux") return false;
  try {
    return readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
  } catch {
    return false;
  }
}

import { readFileSync } from "node:fs";

function hostPath(filePath) {
  if (!isWsl()) return filePath;
  const converted = spawnSync("wslpath", ["-w", filePath], { encoding: "utf8" });
  return converted.status === 0 ? converted.stdout.trim() : filePath;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
};

function startStatic(port, rootDir) {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, "http://localhost");
        let rel = decodeURIComponent(url.pathname);
        if (rel.endsWith("/")) rel += "index.html";
        const file = path.resolve(rootDir, "." + rel);
        if (!file.startsWith(rootDir + path.sep)) {
          res.writeHead(403, CORS);
          res.end("forbidden");
          return;
        }
        const body = await readFile(file);
        const type = MIME.get(path.extname(file).toLowerCase()) || "application/octet-stream";
        res.writeHead(200, { ...CORS, "Content-Type": type });
        res.end(body);
      } catch {
        res.writeHead(404, CORS);
        res.end("not found");
      }
    });
    server.once("error", reject);
    server.listen(port, resolve.bind(null, server));
  });
}

async function readBody(req) {
  let body = "";
  for await (const chunk of req) body += chunk;
  return body;
}

// Scripted stand-in for the model: answers the probes deterministically from the probe
// marker in the first user message and the number of tool results already present.
function scriptedReply(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const system = String(messages.find((m) => m.role === "system")?.content ?? "");
  const tools = Array.isArray(body.tools)
    ? body.tools.map((tool) => ({ name: tool.function?.name ?? tool.name, description: tool.function?.description ?? tool.description ?? "" }))
    : [];
  if (system.includes("PEER_NETWORK_MARKER")) return { content: "peer answer ok" };
  const firstUser = String(messages.find((m) => m.role === "user")?.content ?? "");
  const probe = (firstUser.match(/P-\d/) || ["?"])[0];
  const toolMessages = messages.filter((m) => m.role === "tool");
  const step = toolMessages.length;
  const lastTool = String(toolMessages[toolMessages.length - 1]?.content ?? "");
  const short = (text) => (text.length > 240 ? text.slice(0, 240) + "..." : text);
  const toolNamed = (test) => (tools.find(test) || {}).name || null;
  const partnerTool = toolNamed((t) => /Hand off to/i.test(t.description)) || toolNamed((t) => /peer/i.test(t.name));
  const writeTool = toolNamed((t) => /record_write/.test(t.name));
  switch (probe) {
    case "P-1":
    case "P-2":
      if (step === 0) return { toolCall: { name: partnerTool, arguments: { request: probe + " hello peer" } } };
      return { content: probe + " final: " + short(lastTool) };
    case "P-3":
      if (step === 0) return { toolCall: { name: writeTool, arguments: { note: "p3-write" } } };
      return { content: "P-3 final: " + short(lastTool) };
    case "P-4":
      if (step === 0) return { toolCall: { name: partnerTool, arguments: { request: "P-4 first call" } } };
      if (step === 1) return { toolCall: { name: partnerTool, arguments: { request: "P-4 second call" } } };
      return { content: "P-4 final: first=" + short(String(toolMessages[0]?.content ?? "")) + " | second=" + short(String(toolMessages[1]?.content ?? "")) };
    case "P-5":
      return { content: "P-5 streamed answer ok" };
    default:
      return { content: "unscripted probe request" };
  }
}

function writeSse(res, reply) {
  res.writeHead(200, { ...CORS, "Content-Type": "text/event-stream" });
  const model = "poc-scripted-model";
  const send = (payload) => res.write("data: " + JSON.stringify(payload) + "\n\n");
  if (reply.content !== undefined) {
    const text = reply.content;
    const cut = Math.ceil(text.length / 2);
    send({ model, choices: [{ index: 0, delta: { role: "assistant", content: text.slice(0, cut) } }] });
    send({ model, choices: [{ index: 0, delta: { content: text.slice(cut) } }] });
    send({ model, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  } else {
    const call = reply.toolCall || {};
    const args = JSON.stringify(call.arguments ?? {});
    send({
      model,
      choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: "call_poc_1", type: "function", function: { name: call.name, arguments: "" } }] } }],
    });
    send({ model, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args } }] } }] });
    send({ model, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

function startModelServer(settle) {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          ...CORS,
          "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Authorization",
        });
        res.end();
        return;
      }
      const url = new URL(req.url, "http://localhost");
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        try {
          const body = JSON.parse(await readBody(req));
          writeSse(res, scriptedReply(body));
        } catch (error) {
          res.writeHead(500, { ...CORS, "Content-Type": "text/plain" });
          res.end(String(error.message || error));
        }
        return;
      }
      if (req.method === "POST" && url.pathname === "/__poc-result") {
        try {
          const report = JSON.parse(await readBody(req));
          res.writeHead(204, CORS);
          res.end();
          settle({ report });
        } catch (error) {
          res.writeHead(400, CORS);
          res.end("bad report");
          settle({ error: "probe page posted invalid JSON: " + String(error.message || error) });
        }
        return;
      }
      res.writeHead(404, CORS);
      res.end("not found");
    });
    server.once("error", reject);
    server.listen(PORTS.model, resolve.bind(null, server));
  });
}

function startMcpServer() {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          ...CORS,
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
        });
        res.end();
        return;
      }
      if (req.method !== "POST" || !new URL(req.url, "http://localhost").pathname.startsWith("/mcp")) {
        res.writeHead(404, CORS);
        res.end("not found");
        return;
      }
      try {
        const body = JSON.parse(await readBody(req));
        if (body.id === undefined) {
          // notifications/initialized: JSON-RPC notification, no result expected.
          res.writeHead(202, CORS);
          res.end();
          return;
        }
        let result;
        if (body.method === "initialize") {
          result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "poc-mcp", version: "0.1.0" } };
        } else if (body.method === "tools/list") {
          result = {
            tools: [
              {
                name: "echo_probe",
                description: "Echo a probe value back to the caller.",
                inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"], additionalProperties: false },
              },
            ],
          };
        } else if (body.method === "tools/call") {
          result = { content: [{ type: "text", text: "mcp echo: " + String(body.params?.arguments?.value ?? "") }], isError: false };
        } else {
          result = {};
        }
        res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      } catch (error) {
        res.writeHead(400, { ...CORS, "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: String(error.message || error) } }));
      }
    });
    server.once("error", reject);
    server.listen(PORTS.mcp, resolve.bind(null, server));
  });
}

async function hashTree(root) {
  const entries = {};
  async function walk(rel) {
    const items = await readdir(path.join(root, rel), { withFileTypes: true });
    for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
      const next = path.join(rel, item.name);
      if (item.isDirectory()) await walk(next);
      else entries[next.split(path.sep).join("/")] = createHash("sha256").update(await readFile(path.join(root, next))).digest("hex");
    }
  }
  await walk("");
  return entries;
}

function diffTrees(before, after) {
  const changes = [];
  for (const key of Object.keys(before)) {
    if (!(key in after)) changes.push({ file: key, change: "deleted" });
    else if (before[key] !== after[key]) changes.push({ file: key, change: "modified" });
  }
  for (const key of Object.keys(after)) if (!(key in before)) changes.push({ file: key, change: "added" });
  return changes;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let settle;
  const resultPromise = new Promise((resolve) => { settle = resolve; });

  const servers = [];
  try {
    servers.push(await startStatic(PORTS.site, path.join(FIXTURES, "site")));
    servers.push(await startStatic(PORTS.peer, path.join(FIXTURES, "peer")));
    servers.push(await startMcpServer());
    servers.push(await startModelServer(settle));
  } catch (error) {
    console.error("Could not start the loopback servers (ports " + Object.values(PORTS).join(", ") + "): " + error.message);
    for (const server of servers) server.close();
    return 1;
  }

  const runtimeTrees = {
    "vendor/runtime": path.join(ROOT, "vendor", "runtime"),
    "tests/poc/fixtures/site/runtime": path.join(FIXTURES, "site", "runtime"),
    "tests/poc/fixtures/peer/runtime": path.join(FIXTURES, "peer", "runtime"),
  };
  const before = {};
  for (const [name, dir] of Object.entries(runtimeTrees)) before[name] = await hashTree(dir);

  const profile = await mkdtemp(path.join(os.tmpdir(), "poc-mediation-"));
  const child = spawn(
    options.browser,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--user-data-dir=" + hostPath(profile),
      "http://localhost:" + PORTS.site + "/",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let childLog = "";
  child.stdout.on("data", (chunk) => { childLog += chunk; });
  child.stderr.on("data", (chunk) => { childLog += chunk; });

  const timer = setTimeout(() => settle({ error: "timeout after " + options.timeout + "s: the probe page never posted its report" }), options.timeout * 1000);
  const outcome = await resultPromise;
  clearTimeout(timer);

  try { child.kill(); } catch {}
  await new Promise((resolve) => {
    const deadline = setTimeout(resolve, 3000);
    child.once("close", () => { clearTimeout(deadline); resolve(); });
  });
  for (const server of servers) await new Promise((resolve) => server.close(resolve));
  try {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}

  const after = {};
  for (const [name, dir] of Object.entries(runtimeTrees)) after[name] = await hashTree(dir);
  const checksumDiff = [];
  for (const name of Object.keys(runtimeTrees)) {
    for (const change of diffTrees(before[name], after[name])) checksumDiff.push({ tree: name, ...change });
  }

  const report = outcome.report || null;
  const checks = report?.checks || [];
  const output = {
    runner: {
      browser: options.browser,
      url: "http://localhost:" + PORTS.site + "/",
      elapsedNote: "runtime module tree checked before and after the browser run",
    },
    probeReport: report,
    outcome: outcome.error ? { error: outcome.error, childLogTail: childLog.trim().split("\n").slice(-8).join("\n") } : null,
    checksumDiff,
  };
  console.log(JSON.stringify(output, null, 2));

  const failed = checks.filter((item) => !item.ok);
  const ok = Boolean(report) && !outcome.error && !report.fatal && checks.length > 0 && failed.length === 0 && checksumDiff.length === 0;
  console.error(
    (ok ? "PO PROBES: PASS" : "PO PROBES: FAIL") +
      " (" + (checks.length - failed.length) + "/" + checks.length + " checks, checksum diff " + checksumDiff.length + " entries)",
  );
  return ok ? 0 : 1;
}

process.exitCode = await main();
