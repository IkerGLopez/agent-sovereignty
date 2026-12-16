#!/usr/bin/env node
// Mints a Biscuit fixture for the T-009 Function-side spike: a root Ed25519 key pair, a token
// carrying `right("resource", "read")` and one attenuation block restricting it to
// `operation("read")`. Prints JSON { rootPublicKey, token, rootPrivateKeyHex } — the private key
// is printed so the fixture can be re-minted deterministically by the spike only; it is a test
// key, never a production secret.
//
// Usage: node --experimental-wasm-modules scripts/biscuit-token.mjs
// (Node needs the wasm-modules flag because the published package imports its .wasm as an ESM.)

import { KeyPair, SignatureAlgorithm, Biscuit, BiscuitBuilder } from "@biscuit-auth/biscuit-wasm";

const root = new KeyPair(SignatureAlgorithm.Ed25519);
const builder = new BiscuitBuilder();
builder.addCode('right("resource", "read");');
const token = builder.build(root.getPrivateKey());
const block = Biscuit.block_builder();
block.addCode('check if operation("read");');
const attenuated = token.appendBlock(block);

console.log(JSON.stringify({
  algorithm: "ed25519",
  rootPublicKey: root.getPublicKey().toString(),
  rootPrivateKeyHex: root.getPrivateKey().toString(),
  token: attenuated.toBase64(),
  blocks: attenuated.countBlocks(),
  blockSources: [attenuated.getBlockSource(0).trim(), attenuated.getBlockSource(1).trim()],
}, null, 2));
