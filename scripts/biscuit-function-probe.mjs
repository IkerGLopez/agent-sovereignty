#!/usr/bin/env node
// T-009 spike, Function side: exercises /api/biscuit-verify on a deployed origin with a freshly
// minted attenuated Biscuit token and reports what the Pages Function answered.
//
// Usage: node scripts/biscuit-function-probe.mjs --origin https://<project>.pages.dev
//
// The fixture is minted by scripts/biscuit-token.mjs (needs Node's wasm-modules flag), so this
// runner spawns it rather than importing the package itself.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function usage() {
  console.log("Usage: node scripts/biscuit-function-probe.mjs --origin https://<project>.pages.dev");
}

function parseOrigin(argv) {
  let origin = null;
  while (argv.length) {
    const arg = argv.shift();
    if (arg === "--origin") origin = (argv.shift() || "").replace(/\/$/, "");
    else { usage(); process.exit(2); }
  }
  if (!origin) { usage(); process.exit(2); }
  return origin;
}

const results = [];
function check(ok, name, detail) {
  results.push({ ok, name });
  console.log((ok ? "PASS" : "FAIL") + " [" + name + "] " + detail);
}

async function post(origin, body) {
  const response = await fetch(origin + "/api/biscuit-verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: response.status, json, text };
}

const origin = parseOrigin(process.argv.slice(2));
const minted = spawnSync(process.execPath, ["--experimental-wasm-modules", path.join(ROOT, "scripts", "biscuit-token.mjs")], { encoding: "utf8" });
if (minted.status !== 0) {
  console.error("could not mint the fixture token:\n" + minted.stderr);
  process.exit(1);
}
// The published package prints "biscuit-wasm loading" on import, so take the JSON object only.
const fixture = JSON.parse(minted.stdout.slice(minted.stdout.indexOf("{")));

const get = await fetch(origin + "/api/biscuit-verify");
check(get.status === 200, "endpoint-answers", "GET /api/biscuit-verify -> " + get.status);

const read = await post(origin, { token: fixture.token, rootPublicKey: fixture.rootPublicKey, operation: "read" });
check(read.status === 200 && read.json?.allowed === true, "authorize-read-allowed", JSON.stringify(read.json));

const write = await post(origin, { token: fixture.token, rootPublicKey: fixture.rootPublicKey, operation: "write" });
check(write.status === 200 && write.json?.allowed === false && write.json?.kind === "Unauthorized", "authorize-write-denied", JSON.stringify(write.json));

const otherRoot = { token: fixture.token, rootPublicKey: "ed25519/" + "0".repeat(64), operation: "read" };
const wrongRoot = await post(origin, otherRoot);
check(wrongRoot.status === 200 && wrongRoot.json?.allowed === false && wrongRoot.json?.kind === "InvalidToken", "wrong-root-rejected", JSON.stringify(wrongRoot.json));

const malformed = await post(origin, { token: "not-a-token", rootPublicKey: fixture.rootPublicKey, operation: "read" });
check(malformed.status === 200 && malformed.json?.allowed === false && malformed.json?.kind === "InvalidToken", "malformed-token-rejected", JSON.stringify(malformed.json));

const badRequest = await post(origin, { token: fixture.token, rootPublicKey: fixture.rootPublicKey, operation: "delete-everything" });
check(badRequest.status === 400, "unknown-operation-rejected", JSON.stringify(badRequest.json));

const timings = [read, write, wrongRoot, malformed].map((item) => item.json?.verifyMs).filter((value) => typeof value === "number");
const blocks = read.json?.blocks;
console.log("INFO  [verify-ms] " + JSON.stringify(timings) + " blocks=" + blocks);

// performance.now() has 1 ms resolution in Workers, so one verification reads as 0 ms; repeat the
// verification inside one invocation to get a per-verification figure and see where the Free
// plan's 10 ms CPU budget bites.
for (const repeat of [10, 50]) {
  const bench = await post(origin, { token: fixture.token, rootPublicKey: fixture.rootPublicKey, operation: "read", repeat });
  console.log("INFO  [cpu-repeat=" + repeat + "] status=" + bench.status + " " + (bench.json ? JSON.stringify(bench.json) : bench.text.slice(0, 200)));
}

const failed = results.filter((item) => !item.ok);
console.log((failed.length === 0 ? "OK" : "FAILED") + ": " + (results.length - failed.length) + "/" + results.length + " function checks passed");
process.exitCode = failed.length === 0 ? 0 : 1;
