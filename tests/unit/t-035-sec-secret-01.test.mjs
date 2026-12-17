// SEC-SECRET-01 — no key material in the repository or in any client bundle (spec S5 / T-035;
// NFR-05, plan.md:240; CRY-07, plan.md:415; CRY-08; INV-22; `[P7]`/`[P8]`).
//
// The scan walks every text artefact of the repository outside the ignored trees (node_modules,
// .git, .wrangler, caches) and the three client bundle directories, and fails on PEM private
// keys, Biscuit private keys, private OKP JWKs, provider keys and committed Cloudflare tokens.
// It also asserts the deployed certificate Function reads its root key from context.env only
// and carries no private key literal.
//
// Runner: node --test tests/unit/t-035-sec-secret-01.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKIP_DIRS = new Set([".git", "node_modules", ".wrangler", ".codegraph", ".atl"]);
const BINARY_EXTENSIONS = new Set([".wasm", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".pdf", ".zip"]);

const PATTERNS = [
  ["pem-private-key", /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{24,}/],
  ["biscuit-private-key", /ed25519-private\/[0-9a-fA-F]{16,}/],
  ["private-jwk", /"kty"\s*:\s*"OKP"[\s\S]{0,80}"d"\s*:/],
  ["provider-key", /\boc_sk_[A-Za-z0-9]{12,}/],
  ["cloudflare-token-assignment", /CLOUDFLARE_API_TOKEN\s*=\s*["']?[A-Za-z0-9_-]{16,}/],
];

async function walk(relative, files) {
  const entries = await readdir(path.join(ROOT, relative), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === ".env" || entry.name.startsWith(".env.")) {
      files.push(path.join(relative, entry.name).split(path.sep).join("/"));
      continue;
    }
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(path.join(relative, entry.name), files);
      continue;
    }
    const extension = path.extname(entry.name).toLowerCase();
    if (BINARY_EXTENSIONS.has(extension)) continue;
    files.push(path.join(relative, entry.name).split(path.sep).join("/"));
  }
}

test("SEC-SECRET-01 finds no key material in the repository or in any client bundle", async () => {
  const files = [];
  await walk(".", files);
  assert.ok(files.length > 100, "the scan walked the repository (" + files.length + " files)");

  const findings = [];
  const envFiles = files.filter((file) => /(^|\/)\.env(\.|$)/.test(file));
  assert.deepEqual(envFiles, [], "no committed .env file");

  for (const file of files) {
    let text;
    try {
      text = await readFile(path.join(ROOT, file), "utf8");
    } catch {
      continue;
    }
    for (const [pattern, regexp] of PATTERNS) {
      if (regexp.test(text)) findings.push({ file, pattern });
    }
  }
  assert.deepEqual(findings, [], "no key material in the repository or client bundles");

  // The client bundle directories are covered explicitly (pages, scripts, manifests, fixtures).
  const clientRoots = ["scenario/origin-a", "scenario/origin-b", "scenario/origin-c"];
  for (const root of clientRoots) {
    assert.ok(
      files.some((file) => file.startsWith(root + "/")),
      "the scan covered the client bundle " + root,
    );
  }

  // The certificate Function never embeds the publisher root private key: it reads the
  // deploy-time encrypted binding from context.env only.
  const entry = await readFile(path.join(ROOT, "functions", "api", "session-certificate.js"), "utf8");
  assert.ok(entry.includes("SESSION_CERTIFICATE_ROOT_PRIVATE_KEY"), "the root key binding name is referenced");
  assert.ok(entry.includes("context.env"), "the binding is read from context.env");
  assert.equal(/ed25519-private\/[0-9a-fA-F]{8,}/.test(entry), false, "no private key literal in the Function");
  assert.equal(/oc_sk_[A-Za-z0-9]{8,}/.test(entry), false, "no provider key in the Function");
});
