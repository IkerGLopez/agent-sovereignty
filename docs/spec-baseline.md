# Spec baseline and vendor pin (T-000)

Pinned on 2026-12-16 under the approved decision `[P4]` (plan.md §6.2.7, T-000). The
specification text is **not vendored** (plan.md §6.2.7): it is resolved at its upstream path
at the pinned commit. `vendor/` keeps only the runtime bundle and the two conformance
scripts (S-y).

## Pinned baseline

| Item | Value |
| --- | --- |
| File | `docs/worldwide_agentic_web_mvp_spec.md` in `cognizant-ai-labs/agentic-web` |
| Normative baseline commit | `fd872b9221aeb8ff762b75a5badbf84b23c133cc` |
| Commit date | 2026-11-10T15:50:31Z (opening-of-submissions state) |
| Spec blob at the baseline | `7a09be795cc3eee47f601f1a6bc7dc26d408f7a9` |
| Document header at the baseline | `MVP Profile 0.2 \| 6 November 2026 \| Cognizant AI Lab` |
| Blob URL form | https://github.com/cognizant-ai-labs/agentic-web/blob/fd872b9221aeb8ff762b75a5badbf84b23c133cc/docs/worldwide_agentic_web_mvp_spec.md |

Every `[SPEC §…]` citation in `plan.md` resolves against this commit.

## The four SHAs recorded at reading (verbatim, with dates)

| # | Commit | Date (UTC) | What it is | Spec blob at that commit |
| --- | --- | --- | --- | --- |
| 1 | `fd872b9221aeb8ff762b75a5badbf84b23c133cc` | 2026-11-10T15:50:31Z | opening-of-submissions state; **the normative baseline** (profile 0.2) | `7a09be795cc3eee47f601f1a6bc7dc26d408f7a9` |
| 2 | `a0ceda34e4f2e653223e13e63282abc9b60eaf7c` | 2026-11-19T03:32:01Z | current text at reading (profile 0.3, 18 November 2026) | `b72fcdf433e323e30a6052e9e0c0718b835672c1` |
| 3 | `a793734868a98ad0cf9d26ef3f3ee6596059e3dc` | 2026-11-09T23:09:09Z | first introduction of the spec file | not recorded |
| 4 | `5aa9057dbef821083660eedae26ed507f7c16784` | 2026-12-15T20:22:10Z | repository `main` HEAD at reading | `b72fcdf433e323e30a6052e9e0c0718b835672c1` (identical to #2) |

Observed while recording the pin (2026-12-16):
- The spec file diff between `fd872b92` and `a0ceda34` is 5 insertions and 5 deletions in one
  file. That is consistent with the maintainer statement that the change is links and typo
  fixes; the statement stays second-hand and is **not** a normative equivalence (6.2.7).
- `a0ceda34` and `5aa9057` carry the same spec blob
  (`b72fcdf433e323e30a6052e9e0c0718b835672c1`).

## Clause notes read at `fd872b92` (bounded inventory, S-y)

Line numbers refer to `docs/worldwide_agentic_web_mvp_spec.md` at `fd872b92`. Per S-y this
inventory covers only the clauses `plan.md` already cites.

| Clause at `fd872b92` | Cited by plan.md as | Key sentence read at the baseline | Lines |
| --- | --- | --- | --- |
| §1 Scope and Conformance | `[SPEC §1]` (CON-10; 6.2.7) | "An implementation MAY use different internal libraries or agent frameworks and it conforms when it produces and consumes the same public artifacts and observable behaviors." | 17-25 |
| §1 Scope and Conformance (terms) | `[SPEC §1]` (manifest and peer metadata) | "Peer-link metadata maps named references to other published agent-network URLs, while peer-policy metadata states which peer origins MAY be contacted." | 29-34 |
| §3.1 Minimum Runtime Behavior | `[SPEC §3.1]` (CON-09; 6.4.11 P-3; 6.6.4) | "The runtime MUST validate arguments and show the user the destination and arguments before a write or irreversible operation." | 204-206 |
| §3.1 Minimum Runtime Behavior (outcomes) | `[SPEC §3.1]` | "Timeouts and disconnects after a write begins MUST be reported as having an unknown outcome." | 208-211 |
| §3.3 Minimum Public Files — network artifact | `[SPEC]` network artifact clause (CON-02) | "The reference implementation commonly publishes a resolved network definition as `<network>.network.json`. This filename is a convention, not an interoperability requirement; runtimes use the location declared in the site manifest." | 301-303 |
| §3.3 Minimum Public Files — `links.json` | `[SPEC]` peer-link metadata clause (CON-03) | Row "links.json (peer-network link map) — Publisher-owned default peer-network bindings that map symbolic external-network references in a local network definition to concrete peer-network URLs", and the example with `version: 1` | 278-300 |
| §5 Cross Cutting Security and Privacy Requirements — **Explicit destinations** | **the redirect clause, MED-08** (plan.md:293-296, 460, 871) | "Before an unauthorized third-party contact, the consent mechanism MUST identify the destination origin and the nature of the intended request. A redirect to a different origin MUST be treated as a new destination and evaluated under the same consent policy." | 394-396 |

Related sentence read in the same pass, recorded next to the redirect note: §3.2 "Definition
fetch" (lines 248-252) says "This version follows normal browser fetch redirects and relies
on browser CORS enforcement; it does not require the final network-definition URL to remain
on the manifest's origin." That is the runtime fetch behaviour the upstream gap `[O10]`
and `[L18]` describe; the §5 sentence is the clause MED-08 cites.

## Citation resolution at the pinned baseline

| Citation form in `plan.md` | Resolves at `fd872b92` to |
| --- | --- |
| `[SPEC §1]` | §1 Scope and Conformance |
| `[SPEC §3.1]` | §3.1 Minimum Runtime Behavior |
| `[SPEC]` network artifact clause | §3.3 Minimum Public Files (lines 301-303) |
| `[SPEC]` peer-link metadata clause | §3.3 Minimum Public Files (lines 278-300) |
| `[SPEC]` redirect clause (MED-08) | §5 "Explicit destinations" (lines 394-396) |

No `[SPEC]` citation in `plan.md` is left without a section number at the pinned baseline.

## Vendored copy (not the spec)

Vendor pin: upstream commit `5aa9057dbef821083660eedae26ed507f7c16784` (2026-12-15T20:22:10Z,
`main` HEAD at the time of reading — the tree the plan's `[RT …]` observations were written
against). Observed at T-000: `fd872b92` predates `skills/agentify-website/` (404 for
`skills/agentify-website/scripts/build_network.mjs` and `skills/agentify-website/runtime/engine.js`
at that commit; its runtime lived under `examples/pizza_restaurant_agentified/runtime/` and has
no `build_network.mjs` / `check_partner.mjs`). The spec baseline pin stays `fd872b92`.

| Vendored path | Source at `5aa9057` |
| --- | --- |
| `vendor/runtime/` (39 files, incl. `LICENSE.txt` Apache-2.0 and `README.md`) | `skills/agentify-website/runtime/` |
| `vendor/scripts/build_network.mjs` | `skills/agentify-website/scripts/build_network.mjs` |
| `vendor/scripts/check_partner.mjs` | `skills/agentify-website/scripts/check_partner.mjs` |
| `vendor/templates/bridge/action-bridge.html` (added in T-004) | `skills/agentify-website/templates/bridge/action-bridge.html` |

Not vendored: `serve_site.mjs` (S-y), the specification text (6.2.7), and the rest of
`templates/`. Observation at T-004: `build_network.mjs` reads `../templates/bridge/action-bridge.html`
to write the action bridge whenever a manifest has an `actions` block, so that one template is
vendored; without it the official build fails for any site that ships website actions.

Smoke run at T-000 (Node v22.23.1):
- `node --check vendor/scripts/build_network.mjs` → exit 0
- `node --check vendor/scripts/check_partner.mjs` → exit 0
- `node vendor/scripts/build_network.mjs` (no arguments) → prints usage, exit 2
- `node vendor/scripts/check_partner.mjs` (no arguments) → prints usage, exit 2
- `build_network.mjs` reads `../templates/network.hocon` relative to its own URL and only
  records a warning when it is absent; that template is not part of the vendor copy.

### SHA-256 of the vendored files

| File (under `vendor/`) | sha256 |
| --- | --- |
| `runtime/LICENSE.txt` | `a6cba85bc92e0cff7a450b1d873c0eaa2e9fc96bf472df0247a26bec77bf3ff9` |
| `runtime/README.md` | `ce713080df66304586221bbaac79694d6a88a5127dce12267d4cb9eadc195082` |
| `runtime/action-bridge.js` | `c6446e47af1ccefa3e4e9a99f0fcd142081ad31202de7289bf38714d3a4d0dbc` |
| `runtime/action-transport.js` | `9a9246a63fa667537bdf2b6271388614393349faf36ae292e59bec08cf5bda65` |
| `runtime/actions.js` | `d4e681fdca4700f8924f395ead757ea581c91eca56683e852bea719286a2422a` |
| `runtime/byok.js` | `da921db02f6817c037ec88f155160c8aca404bd62b0f0f3bb85c42451e56c73c` |
| `runtime/cruse-render.js` | `f584709652aa5deccb9063667d79afb46b8e0e7d6bde92e3980d330d14e19d32` |
| `runtime/cruse.js` | `ee53db4db813441f67041870348ecbcfa6e82b1e9c095cc05fd7fbac711a0510` |
| `runtime/discovered-actions.js` | `b6003453bdb00fd51e2920ca505966aec031ea81a5f5c24f7c72845e1c5f0d65` |
| `runtime/engine.js` | `25a200d942ebd4710a30f79d61d7b62ef208a49d6eba69cea46be2f5e36ed412` |
| `runtime/enter-key.js` | `b77bfd17b62748f36a3c2eb0e18546a2c0942a03b76b6504cf546e03466d0098` |
| `runtime/execution-stream.js` | `ffe6bdd5e627535708f2c19ce6eec5bb5a7c0fac0fab9141fba569fc4341ad66` |
| `runtime/form-actions.js` | `220dddb5bc109fd6a53d988cf0d242aea37a07e5a491284207c85eb888c296e6` |
| `runtime/generated/agent-runner.bundle.js` | `c8851e5d28fc751d2ead9f809e66c60d2d3595ed80cb136e59f2219452974a61` |
| `runtime/generated/graph.gen.mjs` | `d3344326b105069bfd7cd2de2bfa42a5e8963f88859a0fc33e678c5113b624af` |
| `runtime/generated/sly_data.gen.mjs` | `653d3d6988109151f3200636ac4f143d66d4e363d4f1ab03af00216ee3c70c04` |
| `runtime/generated/validation.gen.mjs` | `fc56d29878e18fa94f988311fe60f5f2e7823a45498f43139f87619015a59b3a` |
| `runtime/hocon.js` | `1a7e327aeb624db029f75b0426030138fb9ce3cd9573af73aef98d0a820e7da2` |
| `runtime/in-use-line.js` | `242003d81f1a92d252fe54f1ea32e9f1e0f1a43ec869bd28f976013c4468afe6` |
| `runtime/index.js` | `2d363cc0b092719dd8502b3ec99be0f7b70dd391fbf9bd17d3945e15cadede7e` |
| `runtime/kernel.js` | `23b11e3f03872a7bee1ae7685c7ca534e0cb1db0e2cfa9bc73ae2cb28a874083` |
| `runtime/langchain-runner.mjs` | `eba4db2a9305f75405312930628123e61f503f8d1b1132a185a23ee04f14f137` |
| `runtime/llm.js` | `6ee4aa0e5bfe09264c51b9eb56900543bfe4e169a209db5c5a724ecc53bd78d0` |
| `runtime/mcp.js` | `eb2b5a46fd24affbd6e009e6941c9929e5a11cd1e88e70b90c609a045fcfd128` |
| `runtime/model.js` | `c59cfcf895e3b7957459b0d79741754f02f73c45eabf513bfb17a7c0a8194345` |
| `runtime/openrouter-connect.js` | `17aa008b4e03d320d6d265c8fd5e0cea4553859ccb3297a879a9a3341e5eebb6` |
| `runtime/otari-connect.js` | `7b9cc54eb9b7f61846f17f1db10c2b524decacd06ecead3de610f0d146e128ba` |
| `runtime/provider-error.js` | `80fb6d491009e5867ea54e13419dbeb2f795ca5df4609e5f8d4340464acf80a1` |
| `runtime/provider-http-error.js` | `3e95504ec3d900f5b12c47245bcafeaf8a5b079cf5f2c204ab3b5baffef1c3ab` |
| `runtime/remote.js` | `bd431f1dd15d0034799e2842ae7139faf9c61217b128528ffd277febaf57efe9` |
| `runtime/runner.js` | `04b0e80ecb75c78d4d79a0291b220350c99294f4e513ba4fe4eb9bf90f56141a` |
| `runtime/sandbox-worker.js` | `21a94a5ccd3b3605f0fcd4f6e34d19355e1ac341cb585f5e65cb2fcc0ee4d527` |
| `runtime/sandbox.js` | `8c95eb35b871fc44db614d80d5bb7472df9fb0dc8b877b388d6c7c33298d0cea` |
| `runtime/trace.js` | `b2186480f683649795f76ce371241da1c53c24cfcb140f0c57487caf5c7e0f43` |
| `runtime/trusted-types.js` | `a9396b43a7d4e5440cb646844f2f31f59a2802589aafd5abd1c8e5d9289a8b65` |
| `runtime/turn-control.js` | `f291b4733b3b08860b3516f6feffca433b9d7b3939993aa626e9996ebe6eabca` |
| `runtime/turn-status.js` | `378393e6a8939c5f1cd5dc3bc659c4e6835d6fb6aeff5adf09900db9986edbc0` |
| `runtime/ui.js` | `a766f18afe05e98813d1f7dfd66f3bb94082a1a46a851db6bf24b18218421202` |
| `runtime/web-crypto.js` | `7af171a63243d1dc9257f40c234c4a67760898505f37ffcae18474cec3d64361` |
| `scripts/build_network.mjs` | `f100d4376dad5af1fb388961a836086754a5fdf9c7983b42ae4e13206deb6189` |
| `scripts/check_partner.mjs` | `7f6bf1aa7947f2dee3129a16ef6a57548bfaae81b8d851d59ad1cb20c289f145` |
| `templates/bridge/action-bridge.html` | `eeb33a3db01f0165e652ac07449d7a14b65ce07438301632ab8e58e3bda552a3` |
