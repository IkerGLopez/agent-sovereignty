#!/usr/bin/env node
// T-051 / SUB-FREEZE-01 — freeze the digest list of the deployed artifacts and verify free
// public reachability (no account, no cookie, no payment).
//
// Usage:
//   node scripts/freeze-probe.mjs --record [--out <digests.json>]
//   node scripts/freeze-probe.mjs --check [--digests <digests.json>]
//   node scripts/freeze-probe.mjs --self-test
//   node scripts/freeze-probe.mjs --help
//
// `--record` walks the three shipped origin directories (`scenario/origin-a/b/c`), computes
// SHA-256 for every file, fetches the same path from the live `*.pages.dev` origin with an
// anonymous Node fetch (no cookies, no authorization header), requires the live bytes to match
// the shipped bytes, checks root/manifest reachability with no authentication challenge and
// writes the digest list. `--check` re-fetches every recorded path and fails (exit 1) on any
// digest change, missing artifact or lost reachability — run it on the submission day and
// during the judging window (2027-01-11 10:00 PST → 2027-01-18 17:00 PST).
//
// It changes nothing on Cloudflare: reads only.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ORIGINS = Object.freeze([
  { key: "origin-a", url: "https://agent-sovereignty-origin-a.pages.dev", dir: "scenario/origin-a" },
  { key: "origin-b", url: "https://agent-sovereignty-origin-b.pages.dev", dir: "scenario/origin-b" },
  { key: "origin-c", url: "https://agent-sovereignty-origin-c.pages.dev", dir: "scenario/origin-c" },
]);
const DEFAULT_DIGESTS = path.join(ROOT, "docs", "evidence", "T-051-freeze-digests.json");
const CONCURRENCY = 6;

function usage() {
  console.log(
    [
      "Usage: node scripts/freeze-probe.mjs --record [--out <digests.json>]",
      "       node scripts/freeze-probe.mjs --check [--digests <digests.json>]",
      "       node scripts/freeze-probe.mjs --self-test",
      "",
      "Records or re-verifies the SHA-256 digest list of the three deployed origins. run from the repository root.",
    ].join("\n"),
  );
}

function walk(dir, base = dir, out = []) {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, base, out);
    else if (entry.isFile()) out.push(path.relative(base, abs).split(path.sep).join("/"));
  }
  return out;
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function treeDigest(artifacts) {
  const lines = artifacts
    .map((a) => `${a.path}:${a.sha256}`)
    .sort()
    .join("\n");
  return sha256(Buffer.from(lines, "utf8"));
}

function localArtifacts(origin) {
  const dir = path.join(ROOT, origin.dir);
  return walk(dir).map((rel) => {
    const bytes = readFileSync(path.join(dir, rel));
    return { path: rel, sha256: sha256(bytes), bytes: bytes.length };
  });
}

async function fetchArtifact(originUrl, relPath) {
  const url = `${originUrl}/${relPath.split("/").map(encodeURIComponent).join("/")}`;
  const res = await fetch(url, { redirect: "follow", headers: { "cache-control": "no-cache" } });
  const body = Buffer.from(await res.arrayBuffer());
  return { url, status: res.status, sha256: sha256(body), bytes: body.length };
}

async function mapPool(items, worker, concurrency = CONCURRENCY) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function reachability(origin) {
  const checks = [];
  const res = await fetch(`${origin.url}/`, { redirect: "follow" });
  const body = await res.text();
  checks.push({ name: "root-answers-200", ok: res.status === 200, detail: `status ${res.status}` });
  checks.push({
    name: "no-authentication-challenge",
    ok: !res.headers.get("www-authenticate"),
    detail: res.headers.get("www-authenticate") ?? "none",
  });
  checks.push({
    name: "html-document",
    ok: /<html/i.test(body),
    detail: res.headers.get("content-type") ?? "unknown",
  });
  const finalOrigin = new URL(res.url).origin;
  checks.push({ name: "same-origin-no-login-redirect", ok: finalOrigin === origin.url, detail: finalOrigin });
  const man = await fetch(`${origin.url}/agent-manifest.json`, { redirect: "follow" });
  checks.push({ name: "manifest-answers-200", ok: man.status === 200, detail: `status ${man.status}` });
  let manifestParses = false;
  try {
    const parsed = JSON.parse(await man.text());
    manifestParses = Array.isArray(parsed.networks);
  } catch {}
  checks.push({ name: "manifest-parses-json", ok: manifestParses, detail: manifestParses ? "yes" : "no" });
  checks.push({
    name: "manifest-cors-wildcard",
    ok: man.headers.get("access-control-allow-origin") === "*",
    detail: man.headers.get("access-control-allow-origin") ?? "absent",
  });
  return { origin: origin.url, checks, ok: checks.every((c) => c.ok) };
}

async function verifyOrigin(origin, recorded) {
  const live = await mapPool(recorded, async (artifact) => {
    try {
      const got = await fetchArtifact(origin.url, artifact.path);
      return { ...artifact, status: got.status, liveSha256: got.sha256, liveBytes: got.bytes };
    } catch (error) {
      return { ...artifact, status: 0, liveSha256: null, liveBytes: 0, error: String(error) };
    }
  });
  const failures = live.filter(
    (a) => a.status !== 200 || a.liveSha256 !== a.sha256 || a.liveBytes !== a.bytes,
  );
  return { live, failures };
}

async function record(outPath) {
  const document = {
    schema: "agent-sovereignty-freeze/v1",
    task: "T-051",
    test: "SUB-FREEZE-01",
    recordedAt: new Date().toISOString(),
    origins: {},
  };
  const problems = [];
  for (const origin of ORIGINS) {
    const shipped = localArtifacts(origin);
    const { live, failures } = await verifyOrigin(origin, shipped);
    if (failures.length > 0) problems.push(`${origin.key}: ${failures.length} artifact mismatch(es)`);
    const artifacts = Object.fromEntries(live.map((a) => [a.path, { sha256: a.sha256, bytes: a.bytes }]));
    const tree = treeDigest(shipped);
    const reach = await reachability(origin);
    if (!reach.ok) problems.push(`${origin.key}: reachability failed`);
    document.origins[origin.key] = {
      url: origin.url,
      directory: origin.dir,
      fileCount: shipped.length,
      treeSha256: tree,
      reachable: reach.ok,
      artifacts,
    };
    console.log(
      `${failures.length === 0 ? "PASS" : "FAIL"} [SUB-FREEZE-01] ${origin.key}: ${live.length - failures.length}/${live.length} live artifacts match shipped bytes (tree sha256:${tree})`,
    );
    for (const failure of failures.slice(0, 20)) {
      console.log(
        `  FAIL ${origin.key} ${failure.path}: status=${failure.status} shipped=${failure.sha256} live=${failure.liveSha256}`,
      );
    }
    console.log(
      `${reach.ok ? "PASS" : "FAIL"} [SUB-FREEZE-01] ${origin.key} reachability: ${reach.checks
        .map((c) => `${c.name}=${c.ok ? "ok" : `FAIL(${c.detail})`}`)
        .join(", ")}`,
    );
  }
  if (problems.length > 0) {
    for (const problem of problems) console.log(`FAIL [SUB-FREEZE-01] ${problem}`);
    process.exitCode = 1;
    return;
  }
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`);
  const total = Object.values(document.origins).reduce((sum, o) => sum + o.fileCount, 0);
  console.log(`RECORDED ${path.relative(ROOT, outPath).split(path.sep).join("/")} (${total} artifacts)`);
  console.log("OK: SUB-FREEZE-01 digest list recorded");
}

async function check(digestPath) {
  const document = JSON.parse(readFileSync(digestPath, "utf8"));
  let artifactsChecked = 0;
  let failures = 0;
  for (const origin of ORIGINS) {
    const recorded = document.origins?.[origin.key];
    if (!recorded || !recorded.artifacts) {
      console.log(`FAIL [SUB-FREEZE-01] ${origin.key}: missing from recorded digest list`);
      failures++;
      continue;
    }
    const list = Object.entries(recorded.artifacts).map(([p, v]) => ({ path: p, sha256: v.sha256, bytes: v.bytes }));
    const { live, failures: bad } = await verifyOrigin(origin, list);
    artifactsChecked += live.length;
    failures += bad.length;
    const reach = await reachability(origin);
    if (!reach.ok) failures++;
    console.log(
      `${bad.length === 0 ? "PASS" : "FAIL"} [SUB-FREEZE-01] ${origin.key}: ${live.length - bad.length}/${live.length} live artifacts match the recorded digests (tree sha256:${treeDigest(list)}); reachable=${reach.ok}`,
    );
    for (const failure of bad.slice(0, 20)) {
      console.log(
        `  FAIL ${origin.key} ${failure.path}: status=${failure.status} recorded=${failure.sha256} live=${failure.liveSha256}`,
      );
    }
    for (const c of reach.checks.filter((x) => !x.ok)) {
      console.log(`  FAIL ${origin.key} reachability ${c.name}: ${c.detail}`);
    }
  }
  if (failures > 0) {
    console.log(`FAIL: SUB-FREEZE-01 check found ${failures} problem(s)`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `OK: SUB-FREEZE-01 check passed (${artifactsChecked} artifacts match the digest list, 3/3 origins reachable; recorded ${document.recordedAt})`,
  );
}

function selfTest() {
  const artifact = { path: "a.txt", sha256: sha256(Buffer.from("hello")) };
  const digest = treeDigest([artifact]);
  const checks = [
    ["sha256-known", artifact.sha256 === "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"],
    ["tree-digest-stable", digest === treeDigest([artifact]) && digest.length === 64],
    ["tree-digest-order-independent", treeDigest([{ path: "b", sha256: "1" }, { path: "a", sha256: "2" }]) === treeDigest([{ path: "a", sha256: "2" }, { path: "b", sha256: "1" }])],
    ["tree-digest-content-sensitive", digest !== treeDigest([{ path: "a.txt", sha256: sha256(Buffer.from("bye")) }])],
  ];
  for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"} [self-test] ${name}`);
  if (checks.some(([, ok]) => !ok)) {
    process.exitCode = 1;
    return;
  }
  console.log(`OK: self-test ${checks.length}/${checks.length} cases passed`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    usage();
    return;
  }
  if (argv.includes("--self-test")) {
    selfTest();
    return;
  }
  if (argv.includes("--record")) {
    const i = argv.indexOf("--out");
    await record(i >= 0 ? path.resolve(argv[i + 1]) : DEFAULT_DIGESTS);
    return;
  }
  if (argv.includes("--check")) {
    const i = argv.indexOf("--digests");
    await check(i >= 0 ? path.resolve(argv[i + 1]) : DEFAULT_DIGESTS);
    return;
  }
  usage();
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
