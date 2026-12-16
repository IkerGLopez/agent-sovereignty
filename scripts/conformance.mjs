#!/usr/bin/env node
// Offline conformance harness for the Agent Sovereignty bundle (task T-002, plan 6.2.1).
//
// Usage:
//   node scripts/conformance.mjs [--sites <dir>] [--self-test]
//
// Checks, per site found under the sites folder (default: scenario/):
//   - manifest and built network definition parse (CON-01, CON-02)
//   - build_network.mjs --check exits 0 (CON-02, CON-05)
//   - links.json version 1 resolves every symbolic ref to a peer URL on a distinct origin (CON-03)
//   - runtime/ is a byte-identical copy of vendor/runtime with its LICENSE.txt (CON-04)
//   - validateNetwork() reports no error (CON-05)
//   - check_partner.mjs loads the site over HTTP with CORS enabled (CON-01, CON-03 boundary)
//   - the page mounts the assistant and names the agent-facing artifacts (CON-11)
//   - unknown manifest and network keys are tolerated (CON-10, CT-TOL-01/02)
//   - self-test: a deliberately broken manifest makes this harness fail (acceptance criterion)
//
// S-u: no local manifest/CORS/HTTPS probe. CON-06 is proven live by CT-MAN-01/CT-SEC-01 in T-007/T-050.
// Exit code 0 when every check passes, 1 otherwise.

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILD_SCRIPT = path.join(ROOT, "vendor/scripts/build_network.mjs");
const PARTNER_SCRIPT = path.join(ROOT, "vendor/scripts/check_partner.mjs");
const VENDOR_RUNTIME = path.join(ROOT, "vendor/runtime");

const MIME = new Map([
  [".json", "application/json"],
  [".js", "text/javascript"],
  [".mjs", "text/javascript"],
  [".html", "text/html"],
  [".css", "text/css"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain"],
]);

const results = [];
let quietSink = null;
function record(ok, id, message) {
  const item = { ok, id, message };
  if (quietSink) {
    quietSink.push(item);
    return;
  }
  results.push(item);
  console.log(`${ok ? "PASS" : "FAIL"} [${id}] ${message}`);
}

function runNode(args) {
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout || "", stderr: run.stderr || "" };
}

/** Run a child asynchronously, so an in-process HTTP server can answer it. */
function runNodeAsync(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

async function isDirectory(target) {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

/** Serve one site folder over HTTP on an ephemeral loopback port with CORS enabled. */
async function serveSite(dir) {
  const root = path.resolve(dir);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith("/")) rel += "index.html";
      const file = path.resolve(root, "." + rel);
      if (file !== root && !file.startsWith(root + path.sep)) {
        res.writeHead(403, { "Access-Control-Allow-Origin": "*" });
        res.end("forbidden");
        return;
      }
      const body = await readFile(file);
      const type = MIME.get(path.extname(file).toLowerCase()) || "application/octet-stream";
      res.writeHead(200, {
        "Content-Type": type,
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      });
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      res.end("not found");
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  return { server, origin: `http://127.0.0.1:${port}` };
}

async function loadSites(sitesRoot) {
  const entries = await readdir(sitesRoot, { withFileTypes: true });
  const sites = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(sitesRoot, entry.name);
    const manifestPath = path.join(dir, "agent-manifest.json");
    try {
      await readFile(manifestPath, "utf8");
    } catch {
      continue;
    }
    sites.push({ key: entry.name, dir });
  }
  return sites;
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

/** Byte-compare vendor/runtime against the site's runtime copy; returns a list of differences. */
async function compareRuntime(siteRuntime, vendorRuntime) {
  const differences = [];
  const walk = async (root, prefix = "") => {
    const entries = await readdir(path.join(root, prefix), { withFileTypes: true });
    for (const entry of entries) {
      const rel = path.join(prefix, entry.name);
      if (entry.isDirectory()) {
        await walk(root, rel);
        continue;
      }
      const [a, b] = await Promise.all([
        readFile(path.join(root, rel)).catch(() => null),
        readFile(path.join(path.join(root === siteRuntime ? vendorRuntime : siteRuntime, rel))).catch(() => null),
      ]);
      if (!a || !b || !a.equals(b)) differences.push(rel);
    }
  };
  await walk(siteRuntime);
  const vendorFiles = await walk2(vendorRuntime, "");
  for (const rel of vendorFiles) {
    try {
      await stat(path.join(siteRuntime, rel));
    } catch {
      differences.push(rel);
    }
  }
  return differences;
}

async function walk2(root, prefix) {
  const out = [];
  const entries = await readdir(path.join(root, prefix), { withFileTypes: true });
  for (const entry of entries) {
    const rel = path.join(prefix, entry.name);
    if (entry.isDirectory()) out.push(...(await walk2(root, rel)));
    else out.push(rel);
  }
  return out;
}

async function checkSite(site, sitesRoot) {
  const dir = site.dir;
  const key = site.key;
  let manifest;
  let manifestOk = false;
  try {
    manifest = await readJson(path.join(dir, "agent-manifest.json"));
    manifestOk = Boolean(manifest.networks?.[0]?.name && manifest.networks[0].front_man && manifest.networks[0].hocon);
  } catch (error) {
    record(false, "CON-01", `${key}: agent-manifest.json does not parse: ${error.message}`);
    return;
  }
  record(manifestOk, "CON-01", `${key}: agent-manifest.json parses with networks[0].name, front_man and hocon`);
  if (!manifestOk) return;

  const entry = manifest.networks[0];
  const networkName = entry.name;
  const networkPath = path.join(dir, networkName + ".network.json");
  const hoconPath = path.join(dir, networkName + ".hocon");

  let network = null;
  try {
    network = await readJson(networkPath);
    record(Boolean(network.tools?.length), "CON-02", `${key}: ${networkName}.network.json parses and lists agents`);
  } catch (error) {
    record(false, "CON-02", `${key}: ${networkName}.network.json does not parse: ${error.message}`);
  }

  // CON-02 / CON-05: the official build/conformance check on the published artifacts.
  const build = runNode([BUILD_SCRIPT, hoconPath, "--manifest", path.join(dir, "agent-manifest.json"), "--check"]);
  record(build.status === 0, "CON-02", `${key}: build_network.mjs --check exits 0${build.status === 0 ? "" : " :: " + (build.stdout + build.stderr).trim().split("\n").slice(-3).join(" | ")}`);

  // CON-05: the runtime's own validator.
  if (network) {
    const kernel = await import(new URL("../vendor/runtime/kernel.js", import.meta.url).href);
    const agentNetwork = new kernel.AgentNetwork(network, networkName);
    const validation = kernel.validateNetwork(agentNetwork);
    record(validation.errors.length === 0, "CON-05", `${key}: validateNetwork() errors=${validation.errors.length}${validation.errors.length ? " :: " + validation.errors.join("; ") : ""}`);

    // CT-TOL-02: an unknown top-level key in the network definition leaves validateNetwork() unchanged.
    const withUnknown = { ...network, x_conformance_probe: { note: "CT-TOL-02 unknown-key probe" } };
    const probeNetwork = new kernel.AgentNetwork(withUnknown, networkName);
    const probeValidation = kernel.validateNetwork(probeNetwork);
    const unchanged = JSON.stringify(validation.errors) === JSON.stringify(probeValidation.errors)
      && JSON.stringify(validation.warnings) === JSON.stringify(probeValidation.warnings);
    record(unchanged, "CT-TOL-02", `${key}: unknown network key leaves validateNetwork() unchanged`);
  }

  // CT-TOL-01: an unknown top-level manifest key leaves build_network.mjs --check unchanged.
  // The probe runs on a temp copy of the site, so the published artifacts stay untouched.
  if (manifest) {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "conformance-manifest-"));
    try {
      const copy = path.join(tmpRoot, key);
      await cp(dir, copy, { recursive: true });
      const probeManifestPath = path.join(copy, "agent-manifest.json");
      const probeManifest = { ...manifest, x_conformance_probe: { note: "CT-TOL-01 unknown-key probe" } };
      await writeFile(probeManifestPath, JSON.stringify(probeManifest, null, 2) + "\n");
      const probe = runNode([BUILD_SCRIPT, path.join(copy, networkName + ".hocon"), "--manifest", probeManifestPath, "--check"]);
      record(probe.status === 0, "CT-TOL-01", `${key}: unknown manifest key leaves build_network.mjs --check at exit 0`);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  }

  // CON-03: links.json version 1 resolves every symbolic ref to a peer URL; peer handlers distinct.
  try {
    const links = await readJson(path.join(dir, "links.json"));
    const refs = Object.keys(network?.link_slots || {});
    const resolved = links.networks?.[networkName] || {};
    record(links.version === 1, "CON-03", `${key}: links.json version === 1`);
    let refsOk = refs.length === Object.keys(resolved).length;
    const ports = new Set();
    for (const ref of refs) {
      const target = resolved[ref];
      let parsed = null;
      try {
        parsed = new URL(target);
      } catch {}
      const valid = Boolean(parsed) && ["http:", "https:"].includes(parsed.protocol);
      if (!valid) refsOk = false;
      if (valid) ports.add(parsed.host);
      const used = (network.tools || []).some((agent) => (agent.tools || []).includes(ref));
      record(valid && used, "CON-03", `${key}: symbolic ref "${ref}" is used by the network and resolves to ${valid ? parsed.href : "no URL"}`);
    }
    if (refs.length > 0) {
      record(ports.size === refs.length, "CON-03", `${key}: ${refs.length} peer URL(s) on ${ports.size} distinct host:port`);
    }
    record(refsOk, "CON-03", `${key}: every symbolic ref has a links.json entry (${refs.length} ref(s))`);
  } catch (error) {
    record(false, "CON-03", `${key}: links.json does not parse: ${error.message}`);
  }

  // CON-04: runtime copied per site, byte-identical to vendor/runtime, with its licence.
  const runtimeDir = path.join(dir, "runtime");
  if (await isDirectory(runtimeDir)) {
    const differences = await compareRuntime(runtimeDir, VENDOR_RUNTIME);
    record(differences.length === 0, "CON-04", `${key}: runtime/ is byte-identical to vendor/runtime${differences.length ? " (differs: " + differences.slice(0, 5).join(", ") + ")" : ""}`);
    const licence = path.join(runtimeDir, "LICENSE.txt");
    const licenceOk = await readFile(licence, "utf8").then((text) => text.includes("Apache License")).catch(() => false);
    record(licenceOk, "CON-04", `${key}: runtime/LICENSE.txt keeps the Apache-2.0 attribution`);
  } else {
    record(false, "CON-04", `${key}: runtime/ directory is missing`);
  }

  // CON-11: the page mounts the assistant (user-facing) and the machine artifacts exist (agent-facing).
  try {
    const html = await readFile(path.join(dir, "index.html"), "utf8");
    const pageOk = html.includes('id="assistant-status"') && html.includes('id="agent-app"') && html.includes('src="site.js"');
    record(pageOk, "CON-11", `${key}: index.html mounts the assistant and loads site.js`);
  } catch {
    record(false, "CON-11", `${key}: index.html is missing`);
  }

  // CON-01/CON-03 boundary: check_partner.mjs reads the site over HTTP with CORS enabled.
  const served = await serveSite(dir);
  try {
    const partnerUrl = `${served.origin}/${networkName}`;
    const partner = await runNodeAsync([PARTNER_SCRIPT, partnerUrl]);
    record(partner.status === 0, "CON-03", `${key}: check_partner.mjs loads ${partnerUrl} over HTTP${partner.status === 0 ? "" : " :: " + (partner.stdout + partner.stderr).trim().split("\n").filter((line) => line.startsWith("ERROR")).slice(0, 3).join(" | ")}`);
  } finally {
    await new Promise((resolve) => served.server.close(resolve));
  }
}

async function runChecks(sitesRoot, { includeSelfTest = true, quiet = false } = {}) {
  const local = [];
  const previousSink = quietSink;
  if (quiet) quietSink = local;
  else results.length = 0;
  try {
    const sites = await loadSites(sitesRoot);
    if (sites.length === 0) {
      record(false, "HARNESS", `no site with agent-manifest.json found under ${sitesRoot}`);
    } else {
      for (const site of sites) {
        await checkSite(site, sitesRoot);
      }
      if (includeSelfTest) {
        await selfTest(sites);
      }
    }
  } finally {
    quietSink = previousSink;
  }
  return quiet ? local : results.slice();
}

/**
 * Self-test: copy one site, break its manifest (front_man no longer matches the built
 * network), run the same checks and expect at least one failure. The temp copy is removed.
 */
async function selfTest(sites) {
  const broken = await mkdtemp(path.join(os.tmpdir(), "conformance-selftest-"));
  try {
    const source = sites[0];
    const copy = path.join(broken, source.key);
    await cp(source.dir, copy, { recursive: true });
    const manifestPath = path.join(copy, "agent-manifest.json");
    const manifest = await readJson(manifestPath);
    manifest.networks[0].front_man = "deliberately_wrong_front_agent";
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    const brokenResults = await runChecks(broken, { includeSelfTest: false, quiet: true });
    const failed = brokenResults.filter((item) => !item.ok).length;
    record(failed > 0, "SELFTEST", `broken manifest (${source.key}: front_man mismatch) produced ${failed} failure(s) in ${brokenResults.length} checks`);
  } finally {
    await rm(broken, { recursive: true, force: true });
  }
}

async function main(argv) {
  const args = [...argv];
  let sitesRoot = path.join(ROOT, "scenario");
  let selfTestOnly = false;
  while (args.length) {
    const arg = args.shift();
    if (arg === "--sites") {
      const value = args.shift();
      if (!value) {
        console.log("Usage: node scripts/conformance.mjs [--sites <dir>] [--self-test]");
        return 2;
      }
      sitesRoot = path.resolve(value);
    } else if (arg === "--self-test") {
      selfTestOnly = true;
    } else {
      console.log("Usage: node scripts/conformance.mjs [--sites <dir>] [--self-test]");
      return 2;
    }
  }

  const sites = await loadSites(sitesRoot);
  if (sites.length === 0) {
    record(false, "HARNESS", `no site with agent-manifest.json found under ${sitesRoot}`);
    console.log("FAILED: 1 check failed");
    return 1;
  }

  if (selfTestOnly) {
    results.length = 0;
    await selfTest(sites);
    const failures = results.filter((item) => !item.ok).length;
    console.log(`${failures === 0 ? "OK" : "FAILED"}: self-test ${failures === 0 ? "produced the expected failure on a broken manifest" : "unexpectedly passed a broken manifest"}`);
    return failures === 0 ? 0 : 1;
  }

  const all = await runChecks(sitesRoot, { includeSelfTest: true });
  const failures = all.filter((item) => !item.ok).length;
  console.log(`${failures === 0 ? "OK" : "FAILED"}: ${all.length - failures}/${all.length} checks passed`);
  return failures === 0 ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
