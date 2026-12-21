// Unit checks for the T-032 Origin B relocation network declarations and the deployable Pages
// Function entry (spec S3 / plan T-032; S-p one MCP tool only; CON-02/CON-03/CON-10 unchanged).
//
// Runner: node --test tests/unit/t-032-origin-b-declarations.test.mjs (Node 22 built-in).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MCP_PATH,
  MCP_TOOL,
  MCP_TOOL_NAME,
} from "../../scenario/origin-b/mcp-backend.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ORIGIN_B = path.join(ROOT, "scenario", "origin-b");

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

test("Origin B declares the single serverless MCP tool in its manifest and derived discovery files", async () => {
  const manifest = await readJson(path.join(ORIGIN_B, "agent-manifest.json"));
  assert.equal(manifest.agent_mcp.available, true, "the MCP facade is declared available");
  assert.equal(manifest.agent_mcp.endpoint, MCP_PATH, "the manifest names the single MCP endpoint");
  assert.equal(manifest.agent_mcp.tool, MCP_TOOL_NAME, "the manifest names the single MCP tool");
  assert.equal(manifest.deployment.public_mcp_facade, true, "deployment declares the public MCP facade");

  for (const file of ["agent-mcp.json", path.join(".well-known", "nsdeploy-agent.json")]) {
    const copy = await readJson(path.join(ORIGIN_B, file));
    assert.deepEqual(copy, manifest.agent_mcp, `${file} is the manifest's agent_mcp discovery copy`);
  }
  const wellKnown = await readJson(path.join(ORIGIN_B, ".well-known", "nsdeploy.json"));
  assert.deepEqual(wellKnown, manifest.linking, ".well-known/nsdeploy.json is the linking discovery copy");

  // The published network and links remain intact and conformant (CON-02/CON-03).
  const network = await readJson(path.join(ORIGIN_B, "relocation_service.network.json"));
  const links = await readJson(path.join(ORIGIN_B, "links.json"));
  assert.equal(links.version, 1);
  assert.equal(
    links.networks.relocation_service.transport,
    "https://agent-sovereignty-origin-c.pages.dev/transport_company",
  );
  assert.ok(network.tools?.some((agent) => agent.name === "relocation_front"));
  assert.equal(network.metadata.description, manifest.networks[0].description);
  assert.equal(MCP_TOOL.name, MCP_TOOL_NAME, "one tool schema, name fixed");
  assert.equal(Object.keys(MCP_TOOL.inputSchema.properties).includes("authorization"), true);
});

test("the deployable Pages Function entry wraps the single MCP backend with the worker wasm loader", async () => {
  const source = await readFile(path.join(ROOT, "functions", "api", "mcp.js"), "utf8");
  const loader = await readFile(path.join(ROOT, "functions", "_lib", "biscuit.js"), "utf8");
  assert.ok(source.includes("_lib/biscuit.js"), "the Function reuses the shared worker wasm loader");
  assert.ok(source.includes("ensureBiscuit"), "the Function reuses the worker's single bound wasm instance");
  assert.ok(loader.includes("biscuit_bg.wasm"), "the shared loader instantiates the published wasm by hand");
  assert.ok(loader.includes("instantiateBiscuit"), "the shared loader binds the core wasm loader");
  assert.ok(source.includes("createMcpBackend"), "the Function reuses the offline-tested backend");
  assert.ok(/export\s+(async\s+)?function\s+onRequestPost/.test(source), "the Function exports onRequestPost");
  assert.ok(/export\s+(async\s+)?function\s+onRequestGet/.test(source), "the Function exports onRequestGet");
  assert.ok(/export\s+(async\s+)?function\s+onRequestOptions/.test(source), "the Function exports onRequestOptions");
  assert.equal(/second_tool|secondTool|tool2/i.test(source), false, "no second MCP tool handler");
});
