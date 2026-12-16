#!/usr/bin/env node
// Receipts cross-environment probe runner (task T-015, spec S6):
// a receipt signed in Node verifies in the browser and a receipt signed in the browser verifies
// in Node (acceptance criterion of T-015).
//
// Usage:
//   node scripts/receipts-probe.mjs --browser <path-to-browser-executable> [--label <name>] [--timeout <seconds>]
//
// Serves tests/browser/receipts.html on an ephemeral loopback origin together with the pure-ESM
// core modules (/core/*), starts the given browser headless, hands it a Node-signed receipt and
// public key via /input, then verifies the browser-signed receipt and chain it posts back to
// /result. Prints the observed JSON and exits 0 only when every browser and Node check holds.

import { spawn, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { issue, validateChain, verify, canonicalize } from "../core/receipts/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const CORE_DIR = path.join(ROOT, "core");
const PROBE_HTML_PATH = path.join(ROOT, "tests", "browser", "receipts.html");
const ED25519 = { name: "Ed25519" };

function usage() {
  console.log("Usage: node scripts/receipts-probe.mjs --browser <path-to-browser-executable> [--label <name>] [--timeout <seconds>]");
}

function parseArgs(argv) {
  const options = { browser: null, label: null, timeout: 60 };
  while (argv.length) {
    const arg = argv.shift();
    if (arg === "--browser") options.browser = argv.shift();
    else if (arg === "--label") options.label = argv.shift();
    else if (arg === "--timeout") options.timeout = Number(argv.shift());
    else { usage(); process.exit(2); }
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

function b64url(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

function fromBase64Url(text) {
  return new Uint8Array(Buffer.from(text, "base64url"));
}

/** The Node side of the probe: one key, one signed receipt and a two-entry chain. */
async function buildNodeInput() {
  const keys = await crypto.subtle.generateKey(ED25519, true, ["sign", "verify"]);
  const publicKeyRaw = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)));
  const now = Date.UTC(2026, 11, 16, 12, 0, 0);
  const first = await issue(
    { decision: "deny", reasonCode: "default-deny", labelsInvolved: ["postcode"], intentId: "intent-node-1" },
    keys.privateKey,
    { now, nonce: "A".repeat(22) },
  );
  const second = await issue(
    { decision: "allow", reasonCode: "policy-allow", labelsInvolved: ["public"], intentId: "intent-node-2" },
    keys.privateKey,
    { now: now + 1000, nonce: "Q".repeat(22), previous: first.signedReceipt },
  );
  if (!first.signedReceipt || !second.signedReceipt) {
    throw new Error("the Node side could not sign the probe receipts");
  }
  const input = {
    nodePublicKeyRaw: publicKeyRaw,
    nodeSignedReceipt: first.signedReceipt,
    nodeChain: [first.signedReceipt, second.signedReceipt],
  };
  const selfCheck = {
    nodeOwnVerify: await verify(first.signedReceipt, keys.publicKey),
    nodeOwnChain: { ...(await validateChain(input.nodeChain, keys.publicKey)) },
  };
  return { input, selfCheck };
}

/** The Node half of the cross-check: verify what the browser signed. */
async function verifyBrowserOutput(result) {
  const nodeChecks = {};
  try {
    const browserPublicKey = await crypto.subtle.importKey(
      "raw",
      fromBase64Url(result.browserPublicKeyRaw),
      ED25519,
      true,
      ["verify"],
    );
    const browserSignedReceipt = result.browserSignedReceipt;
    if (!browserSignedReceipt) throw new Error("the browser posted no signed receipt");
    const ownChain = await validateChain(result.browserChain, browserPublicKey);
    const reorderedChain = await validateChain([...result.browserChain].reverse(), browserPublicKey);
    const parsedCanonical = JSON.parse(browserSignedReceipt.canonical);
    nodeChecks["verify-browser-signed-receipt"] = {
      ok: (await verify(browserSignedReceipt, browserPublicKey)) === true,
    };
    nodeChecks["validate-browser-chain"] = { ok: ownChain.ok === true, value: { ...ownChain } };
    nodeChecks["reject-browser-chain-reordered"] = {
      ok: reorderedChain.ok === false && reorderedChain.reasonCode === "chain-reordered",
      value: { ...reorderedChain },
    };
    nodeChecks["canonical-jcs-parity"] = {
      ok: canonicalize(parsedCanonical) === browserSignedReceipt.canonical,
      value: { canonicalLength: browserSignedReceipt.canonical.length },
    };
  } catch (error) {
    nodeChecks["node-side-error"] = { ok: false, error: String((error && error.message) || error) };
  }
  return nodeChecks;
}

const CONTENT_TYPES = {
  ".js": "text/javascript; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const EXPECTED_CHECKS = {
  "subtle-present": (value) => value === true,
  "import-node-public-key-raw": (value) => value.algorithm === "Ed25519",
  "verify-node-signed-receipt": (value) => value.verified === true,
  "reject-node-tampered-receipt": (value) => value.tamperedDistinct === true && value.verified === false,
  "validate-node-chain": (value) => value.result.ok === true,
  "reject-node-chain-reordered": (value) => value.result.ok === false && value.result.reasonCode === "chain-reordered",
  "canonicalize-jcs-sample": (value) => value.canonical === '{"a":2,"b":1,"numbers":[1e+21,0,333333333.3333333]}',
  "reject-low-entropy-commitment": (value) => value.leaked === false,
  "generate-browser-ed25519-key": (value) => value.rawBytes === 32 && value.privateExtractable === false,
  "browser-signs-chain": (value) => value.sequences[0] === 0 && value.sequences[1] === 1 && typeof value.secondPreviousDigest === "string",
  "browser-verifies-own-chain": (value) => value.verified === true && value.chain.ok === true,
  "reject-own-chain-reordered": (value) => value.result.ok === false && value.result.reasonCode === "chain-reordered",
};

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let html;
  try {
    html = await readFile(PROBE_HTML_PATH, "utf8");
  } catch (error) {
    console.error("Could not read the probe page: " + error.message);
    return 1;
  }
  const { input, selfCheck } = await buildNodeInput();

  let settle;
  const resultPromise = new Promise((resolve) => { settle = resolve; });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname);
    if (req.method === "GET" && pathname === "/") {
      res.writeHead(200, { "Content-Type": CONTENT_TYPES[".html"], "Cache-Control": "no-store" });
      res.end(html);
      return;
    }
    if (req.method === "GET" && pathname === "/input") {
      res.writeHead(200, { "Content-Type": CONTENT_TYPES[".json"], "Cache-Control": "no-store" });
      res.end(JSON.stringify(input));
      return;
    }
    if (req.method === "GET" && pathname.startsWith("/core/")) {
      const resolved = path.resolve(CORE_DIR, pathname.slice("/core/".length));
      if (!resolved.startsWith(CORE_DIR + path.sep) || !existsSync(resolved)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": CONTENT_TYPES[path.extname(resolved)] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      res.end(readFileSync(resolved));
      return;
    }
    if (req.method === "POST" && pathname === "/result") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        res.writeHead(204);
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

  const profile = await mkdtemp(path.join(os.tmpdir(), "receipts-probe-"));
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
    nodeSelfCheck: selfCheck,
    ...outcome,
  };

  if (outcome.error) {
    report.childExit = childExit;
    report.childLogTail = childLog.trim().split("\n").slice(-8).join("\n");
    console.log(JSON.stringify(report, null, 2));
    return 1;
  }

  const result = outcome.result;
  const browserChecks = result.checks || {};
  const browserFailures = [];
  for (const [checkName, predicate] of Object.entries(EXPECTED_CHECKS)) {
    const check = browserChecks[checkName];
    if (!check || !check.ok) {
      browserFailures.push(checkName + ": " + ((check && check.error) || "missing"));
    } else if (!predicate(check.value)) {
      browserFailures.push(checkName + ": unexpected value " + JSON.stringify(check.value));
    }
  }
  const nodeChecks = result.error ? {} : await verifyBrowserOutput(result);
  const nodeFailures = Object.entries(nodeChecks)
    .filter(([, value]) => !value.ok)
    .map(([checkName, value]) => checkName + ": " + JSON.stringify(value));
  const selfFailures = [];
  if (selfCheck.nodeOwnVerify !== true) selfFailures.push("node-own-verify");
  if (selfCheck.nodeOwnChain.ok !== true) selfFailures.push("node-own-chain");

  report.nodeChecks = nodeChecks;
  report.failures = [...selfFailures, ...browserFailures, ...nodeFailures];
  if (result.error) report.pageError = result.error;
  console.log(JSON.stringify(report, null, 2));
  return report.failures.length === 0 ? 0 : 1;
}

process.exitCode = await main();
