# Vendored upstream files (T-000)

Source: https://github.com/cognizant-ai-labs/agentic-web at commit
`5aa9057dbef821083660eedae26ed507f7c16784` (2026-12-15T20:22:10Z), licence Apache-2.0 (see
`runtime/LICENSE.txt`). Copied unchanged.

- `runtime/` — from `skills/agentify-website/runtime/` (copied per site, unchanged)
- `scripts/build_network.mjs`, `scripts/check_partner.mjs` — from `skills/agentify-website/scripts/`
- `templates/bridge/action-bridge.html` — from `skills/agentify-website/templates/bridge/`; added in
  T-004 because `build_network.mjs` reads this one template to write the action bridge of any site
  whose manifest has an `actions` block (S-y still drops `serve_site.mjs` and the rest of `templates/`)

Not vendored: `serve_site.mjs` (S-y) and the specification text (plan.md §6.2.7). The spec
pin and the checksum list are in `docs/spec-baseline.md`.
