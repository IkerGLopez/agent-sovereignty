#!/usr/bin/env node
// Live probes CT-MAN-01 and CT-SEC-01 (T-007 / T-050) against one or more deployed origins.
//
// Usage:
//   node scripts/live-probes.mjs --origin https://<project>.pages.dev [--origin ...] [--path /]
//   node scripts/live-probes.mjs --self-test
//
// CT-MAN-01: agent-manifest.json is reachable over HTTPS, answers 200, parses as JSON and carries
//            an Access-Control-Allow-Origin header.
// CT-SEC-01: every public artifact (manifest, <network>.network.json, links.json, runtime/index.js)
//            is served over HTTPS with a CORS header and no mixed content.
// Companion checks printed with the same run: the network validates in the runtime's validator,
// links.json is version 1 and the page answers 200. Exit code 0 only when every check passes.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KERNEL = path.join(ROOT, "vendor", "runtime", "kernel.js");

function usage() {
  console.log("Usage: node scripts/live-probes.mjs --origin https://<project>.pages.dev [--origin ...]");
  console.log("       node scripts/live-probes.mjs --self-test");
}

function parseArgs(argv) {
  const origins = [];
  while (argv.length) {
    const arg = argv.shift();
    if (arg === "--origin") {
      const value = argv.shift();
      if (!value) { usage(); process.exit(2); }
      origins.push(value.replace(/\/$/, ""));
    } else {
      usage();
      process.exit(2);
    }
  }
  if (origins.length === 0) { usage(); process.exit(2); }
  return origins;
}

// Artifact URLs are the http(s) URLs a manifest publishes. Loopback peers (localhost, 127.0.0.1,
// ::1, 0.0.0.0) are declared development peers, not public artifacts of this origin, so they are
// ignored here and reported as an informational line instead of a mixed-content failure.
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);

function collectUrls(value, out = []) {
  if (typeof value === "string") {
    if (/^https?:\/\//.test(value)) out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectUrls(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectUrls(item, out);
  }
  return out;
}

function isLoopbackUrl(url) {
  try { return LOOPBACK_HOSTS.has(new URL(url).hostname); } catch { return false; }
}

function classifyManifestUrls(manifest) {
  const urls = collectUrls(manifest);
  return {
    insecure: urls.filter((url) => url.startsWith("http://") && !isLoopbackUrl(url)),
    loopback: urls.filter(isLoopbackUrl),
  };
}

const results = [];
function check(ok, id, message) {
  results.push({ ok, id, message });
  console.log((ok ? "PASS" : "FAIL") + " [" + id + "] " + message);
}

async function getText(url) {
  const response = await fetch(url, { redirect: "manual" });
  const text = await response.text().catch(() => "");
  return { status: response.status, headers: response.headers, text };
}

async function probeOrigin(origin) {
  let parsed;
  try { parsed = new URL(origin); } catch { check(false, "CT-SEC-01", origin + ": not a URL"); return; }
  check(parsed.protocol === "https:", "CT-SEC-01", origin + ": origin scheme is https");

  // CT-MAN-01: the manifest, over HTTPS, with CORS, parseable.
  let manifest = null;
  try {
    const res = await getText(origin + "/agent-manifest.json");
    const cors = res.headers.get("access-control-allow-origin");
    check(res.status === 200, "CT-MAN-01", origin + "/agent-manifest.json answers 200 (got " + res.status + ")");
    check(Boolean(cors), "CT-MAN-01", origin + "/agent-manifest.json has Access-Control-Allow-Origin" + (cors ? " (" + cors + ")" : ""));
    try {
      manifest = JSON.parse(res.text);
      check(true, "CT-MAN-01", origin + "/agent-manifest.json parses as JSON");
    } catch (error) {
      check(false, "CT-MAN-01", origin + "/agent-manifest.json does not parse: " + error.message);
    }
    if (manifest) {
      const { insecure, loopback } = classifyManifestUrls(manifest);
      check(insecure.length === 0, "CT-SEC-01", origin + "/agent-manifest.json has no http:// artifact URLs" + (insecure.length ? " (found " + insecure.join(", ") + ")" : ""));
      if (loopback.length) {
        console.log("INFO  [CT-SEC-01] " + loopback.length + " loopback URL(s) in the manifest ignored as non-public peers (" + [...new Set(loopback)].join(", ") + ")");
      }
    }
  } catch (error) {
    check(false, "CT-MAN-01", origin + "/agent-manifest.json could not be fetched: " + error.message);
  }

  // The remaining public artifacts: HTTPS + CORS (CT-SEC-01).
  const networkName = manifest?.networks?.[0]?.name || null;
  const artifacts = ["/links.json", "/runtime/index.js"];
  if (networkName) artifacts.push("/" + networkName + ".network.json");
  for (const artifact of artifacts) {
    const url = origin + artifact;
    try {
      const res = await getText(url);
      const cors = res.headers.get("access-control-allow-origin");
      check(res.status === 200 && Boolean(cors), "CT-SEC-01", url + " answers 200 with CORS (status " + res.status + ", CORS " + (cors || "missing") + ")");
    } catch (error) {
      check(false, "CT-SEC-01", url + " could not be fetched: " + error.message);
    }
  }

  // Companion checks: the network validates, links.json is version 1 and the page answers.
  if (manifest && networkName) {
    try {
      const res = await getText(origin + "/" + networkName + ".network.json");
      const network = JSON.parse(res.text);
      const kernel = await import(new URL("file://" + KERNEL).href);
      const validation = kernel.validateNetwork(new kernel.AgentNetwork(network, networkName));
      check(validation.errors.length === 0, "CT-SEC-01", origin + "/" + networkName + ".network.json validateNetwork() errors=" + validation.errors.length + (validation.errors.length ? " :: " + validation.errors.join("; ") : ""));
    } catch (error) {
      check(false, "CT-SEC-01", origin + "/" + networkName + ".network.json did not validate: " + error.message);
    }
    try {
      const res = await getText(origin + "/links.json");
      const links = JSON.parse(res.text);
      check(links.version === 1, "CT-SEC-01", origin + "/links.json version === 1");
    } catch (error) {
      check(false, "CT-SEC-01", origin + "/links.json does not parse: " + error.message);
    }
  }
  try {
    const res = await getText(origin + "/");
    check(res.status === 200, "CT-SEC-01", origin + "/ answers 200");
  } catch (error) {
    check(false, "CT-SEC-01", origin + "/ could not be fetched: " + error.message);
  }
}

// Self-test of the manifest URL classifier, the only part of this script that runs without a live
// origin. It pins the three outcomes T-007 depends on: https-only, declared loopback peers, and a
// public http:// artifact URL that must fail CT-SEC-01.
function selfTest() {
  const cases = [
    {
      name: "an https-only manifest has no insecure and no loopback URL",
      manifest: { networks: [{ name: "n", hocon: "https://origin.example/n.network.json" }], allowed_peers: [] },
      expect: { insecure: [], loopback: [] },
    },
    {
      name: "declared localhost peers count as loopback, not as insecure artifact URLs",
      manifest: { allowed_peers: ["http://localhost:8082", "http://localhost:8083"] },
      expect: { insecure: [], loopback: ["http://localhost:8082", "http://localhost:8083"] },
    },
    {
      name: "a public http:// artifact URL is reported as insecure",
      manifest: { networks: [{ name: "n", hocon: "http://origin.example/n.network.json" }], llm_router: { base_url: "https://api.example/v1" } },
      expect: { insecure: ["http://origin.example/n.network.json"], loopback: [] },
    },
    {
      name: "a malformed URL string does not throw",
      manifest: { allowed_peers: ["http://[bad"] },
      expect: { insecure: ["http://[bad"], loopback: [] },
    },
  ];
  const sort = (list) => [...list].sort().join(",");
  let failures = 0;
  for (const item of cases) {
    let got;
    try {
      got = classifyManifestUrls(item.manifest);
    } catch (error) {
      got = { insecure: [], loopback: [], error: error.message };
    }
    const ok = !got.error && sort(got.insecure) === sort(item.expect.insecure) && sort(got.loopback) === sort(item.expect.loopback);
    if (!ok) failures++;
    console.log((ok ? "PASS" : "FAIL") + " [self-test] " + item.name + (ok ? "" : " (got insecure=[" + got.insecure.join(",") + "] loopback=[" + got.loopback.join(",") + "]" + (got.error ? " error=" + got.error : "") + ")"));
  }
  console.log((failures === 0 ? "OK" : "FAILED") + ": self-test " + (cases.length - failures) + "/" + cases.length + " cases passed");
  return failures === 0 ? 0 : 1;
}

const argv = process.argv.slice(2);
if (argv.includes("--self-test")) {
  process.exitCode = selfTest();
} else {
  const origins = parseArgs(argv);
  for (const origin of origins) await probeOrigin(origin);
  const failed = results.filter((item) => !item.ok);
  console.log((failed.length === 0 ? "OK" : "FAILED") + ": " + (results.length - failed.length) + "/" + results.length + " live checks passed");
  process.exitCode = failed.length === 0 ? 0 : 1;
}
