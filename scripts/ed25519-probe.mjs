#!/usr/bin/env node
// WebCrypto Ed25519 browser probe runner (task T-003, decision [P3]).
//
// Usage:
//   node scripts/ed25519-probe.mjs --browser <path-to-browser-executable> [--label <name>] [--timeout <seconds>]
//
// Serves tests/browser/ed25519-probe.html on an ephemeral loopback origin, starts the
// given browser headless against it, and prints the JSON result the page posts back.
// Prints what was measured on which browser; nothing is installed and nothing is changed.

import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROBE_HTML_PATH = path.join(HERE, "..", "tests", "browser", "ed25519-probe.html");

function usage() {
  console.log("Usage: node scripts/ed25519-probe.mjs --browser <path-to-browser-executable> [--label <name>] [--timeout <seconds>]");
}

function parseArgs(argv) {
  const options = { browser: null, label: null, timeout: 45 };
  while (argv.length) {
    const arg = argv.shift();
    if (arg === "--browser") options.browser = argv.shift();
    else if (arg === "--label") options.label = argv.shift();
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
  if (!options.label) options.label = path.basename(options.browser);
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

/** A Windows executable invoked from WSL needs a Windows path for its arguments. */
function hostPath(filePath) {
  if (!isWsl()) return filePath;
  const converted = spawnSync("wslpath", ["-w", filePath], { encoding: "utf8" });
  return converted.status === 0 ? converted.stdout.trim() : filePath;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let html;
  try {
    html = await readFile(PROBE_HTML_PATH, "utf8");
  } catch (error) {
    console.error("Could not read the probe page: " + error.message);
    return 1;
  }

  let settle;
  const resultPromise = new Promise((resolve) => { settle = resolve; });
  const server = createServer((req, res) => {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(html);
      return;
    }
    if (req.method === "POST" && req.url === "/result") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*" });
        res.end();
        try {
          settle({ result: JSON.parse(body) });
        } catch (error) {
          settle({ error: "the page posted invalid JSON: " + error.message, raw: body.slice(0, 500) });
        }
      });
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  const url = "http://127.0.0.1:" + port + "/";

  const profile = await mkdtemp(path.join(os.tmpdir(), "ed25519-probe-"));
  const name = path.basename(options.browser).toLowerCase();
  const args = name.includes("firefox")
    ? ["--headless", "--no-remote", "--profile", hostPath(profile), url]
    : ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--user-data-dir=" + hostPath(profile), url];

  const child = spawn(options.browser, args, { stdio: ["ignore", "pipe", "pipe"] });
  let childLog = "";
  child.stdout.on("data", (chunk) => { childLog += chunk; });
  child.stderr.on("data", (chunk) => { childLog += chunk; });
  let childExit = null;
  child.on("close", (code) => { childExit = code; });

  const timer = setTimeout(() => settle({ error: "timeout after " + options.timeout + "s; the page never posted a result" }), options.timeout * 1000);
  const outcome = await resultPromise;
  clearTimeout(timer);

  // Best effort: stop the browser and remove the temporary profile.
  try { child.kill(); } catch {}
  await new Promise((resolve) => {
    const deadline = setTimeout(resolve, 3000);
    child.once("close", () => { clearTimeout(deadline); resolve(); });
  });
  await new Promise((resolve) => server.close(resolve));
  try {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}

  const report = {
    label: options.label,
    browser: options.browser,
    url,
    timeoutSeconds: options.timeout,
    ...outcome,
  };
  if (outcome.error) {
    report.childExit = childExit;
    report.childLogTail = childLog.trim().split("\n").slice(-8).join("\n");
  }
  console.log(JSON.stringify(report, null, 2));

  if (outcome.error) return 1;
  const result = outcome.result;
  if (result.error) return 1;
  const failures = Object.entries(result.checks || {}).filter(([, value]) => !value.ok);
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = await main();
