# Hackathon

## General Information

- Name: Open Agentic Web Challenge
- Edition: Inaugural edition (2026–2027).
- Organizer: Cognizant Technology Solutions Corporation, with Cognizant AI Lab, Mozilla, MIT Media Lab's NANDA program, AWS, UT Austin School of Computing and AI Commons.
- Official URL: https://cognizant-agenticweb.devpost.com/
- Selected challenge: Open Agentic Web Challenge; specific project idea pending selection.
- Participation mode: Online, public; individuals, teams and organizations may enter. Individual participation is assumed for planning, pending owner confirmation.
- Start date: 2026-11-11 20:00 PST (2026-11-12 04:00 UTC / 05:00 CET).
- Submission deadline: 2027-01-11 08:00 PST (16:00 UTC / 17:00 CET).
- Time zone: Official schedule uses Pacific Time; project planning uses Europe/Madrid.

## Problem Statement

AI agents are commonly confined to proprietary platforms. The challenge seeks an interoperable web where independently published agents can be discovered, inspected and composed using existing browser and web infrastructure rather than a single controlling platform.

## Objectives

- Deliver a useful agentic website or demonstrate reusable infrastructure through a compliant website.
- Enable interoperability while preserving user control, privacy and trust.
- Contribute to an open ecosystem rather than merely embedding a conventional chatbot.
- Possible directions (not separate mandatory tracks): agentifying existing websites, cross-site task coordination, discovery, identity, trust, and reusable developer tooling.

Sources: [Overview](https://cognizant-agenticweb.devpost.com/), [Cognizant announcement](https://news.cognizant.com/2026-11-12-The-Open-Agentic-Web-Challenge-building-an-agent-economy-that-works-for-everyone), [Resources](https://cognizant-agenticweb.devpost.com/resources).

## Official Rules

- Free registration; legal age of majority and geographical eligibility restrictions apply.
- Existing projects are permitted if substantially improved during the competition and those improvements are explained.
- Entrants retain ownership; submissions must respect third-party intellectual property, privacy and licensing rights.
- Multiple materially distinct entries are allowed. Teams must designate an authorized representative.
- Employees of the sponsor, partners or affiliates (including teams containing such employees) qualify only for the employee award.
- The overview explicitly calls for open-source contributions; do not assume that a proprietary submission is acceptable.
- See the [complete official rules](https://cognizant-agenticweb.devpost.com/rules), especially sections 3–6. This summary does not replace them.

## Functional Requirements

- Deploy an operational public website with an interface through which people or software agents can invoke its agent network.
- Publish the network's capabilities in a compliant JSON artifact and provide a browser runtime.
- Agents should interact with their host website; integration with peer websites is optional at project level, subject to runtime conformance.
- Visitor-facing model/key configuration is optional.

## Technical Requirements

Read the [MVP specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md) before choosing an architecture. The current main-branch document identifies itself as MVP Profile 0.3 (18 November 2026). The rules refer to the specification at the opening of submissions; the exact baseline commit has not been verified. Resolve this version discrepancy before freezing requirements.

Technical checklist derived from the current specification, not a substitute for its normative MUST/SHOULD/MAY clauses:

- Publish `agent-manifest.json`, a resolved declarative JSON network definition compatible with the Neuro SAN data model, and peer-link metadata (`links.json` for symbolic references). A conventional network filename is `<network>.network.json`.
- Identify the entry agent, agent functions, instructions, allowed tools and invocation schemas. Do not rely on unresolved server-local includes or environment substitutions in published artifacts.
- Execute orchestration in JavaScript in the browser; validate the graph, delegate calls, handle errors and bound execution.
- Support model inference configuration and peer composition through URLs, using the caller's runtime and inference policy. Backend capabilities may supplement browser agents.
- Apply HTTPS in production, CORS for public artifacts, explicit peer policies and consent at third-party boundaries. Keep credentials and private context isolated by default.
- Use MCP as the runtime baseline for tools/data; validate action inputs and obtain confirmation for write or irreversible operations. Do not blindly retry writes with unknown outcomes.
- Coded-tool bundles and extra discovery metadata are optional; their additional security rules apply when implemented.

Prefer the reference runtime unless there is a project-specific reason to implement another. The specification allows alternative compatible implementations.

## Mandatory Technologies

- Standard open web technologies and compatibility with the official agentic web specification.
- Browser-side JavaScript runtime and publicly retrievable JSON network artifacts.
- No mandated LLM vendor, hosting provider or UI framework identified.
- Neuro SAN's network data model is required by the current profile; using the Neuro SAN server framework itself is optional.
- Optional tooling: Mozilla Otari, Neuro SAN, NANDA Index, AWS services.

## Restrictions

- Keep the entry available for judges at no cost and without access barriers until judging ends.
- Materials must be in English or accompanied by English translations.
- No substantive entry modifications after the deadline, except narrowly authorized corrections.
- Prior sponsor/administrator financial or preferential support may disqualify an entry under the rules.
- Do not expose secrets in public agent definitions or bypass browser security.
- No unauthorized third-party media in the demonstration.

## Evaluation Criteria

Source: [Official rules, section 6](https://cognizant-agenticweb.devpost.com/rules).

Stage 1: binary conformance check. Noncompliant websites do not advance.

Stage 2: four equally weighted criteria (25% each):

| Criterion | What to demonstrate |
| --- | --- |
| Technological Implementation | Robust implementation that makes meaningful use of the specification. |
| Design | A cohesive end-to-end product rather than an isolated prototype. |
| Potential Impact | A concrete audience and problem, credible demonstrated benefit, and optionally shared community tooling. |
| Quality of the Idea | Original application and a convincing understanding of the domain. |

Tie-breaking follows the listed criterion order, then a judges' vote if still tied. Evaluation may involve expert panels, peer review or automated analysis.

## Prizes

| Award | Cash (USD) | Mozilla Otari credits (USD) |
| --- | ---: | ---: |
| First place | 5,000 | 1,500 |
| Second place | 3,000 | 750 |
| Third place | 2,000 | 500 |
| Employee prize | — | 250 |
| Total | 10,000 | 3,000 |

Each award also lists swag and social promotion. One winner per category. Source: [Devpost overview](https://cognizant-agenticweb.devpost.com/).

## Datasets & Resources

No mandatory dataset is identified in the published challenge materials.

- [Official resources and FAQ](https://cognizant-agenticweb.devpost.com/resources)
- [Reference implementation and getting-started guide](https://github.com/cognizant-ai-labs/agentic-web)
- [MVP specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)
- [Agentify website skill](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website)
- [Example websites](https://github.com/cognizant-ai-labs/agentic-web/tree/main/examples)
- [Mozilla Otari](https://otari.ai/): optional LLM gateway.
- [NANDA Index](https://nandaindex.org/): optional agent discovery and verification infrastructure.

## Official Repositories

- https://github.com/cognizant-ai-labs/agentic-web — principal repository, Apache-2.0; examples, reference runtime, technical documentation and scripts.
- https://github.com/cognizant-ai-labs/agentic-web/issues — technical issues.
- https://github.com/cognizant-ai-labs/agentic-web/discussions — technical discussions.

## Deliverables

- [ ] Public URL of the compliant working website.
- [ ] Public network JSON and manifest, runtime and interaction interface.
- [ ] English project description explaining capabilities and behavior.
- [ ] Public YouTube demo URL.
- [ ] At least one website screenshot.
- [ ] If Otari is used: account email and brief feedback describing a problem and improvement.
- [ ] Optional: links to additional community tools or services.
- [ ] Recommended: public source repository with license, README, reproducible setup and testing instructions (the submission checklist does not separately enumerate a repository URL; the overview calls for open source).

## Submission Instructions

1. Register on [Devpost](https://cognizant-agenticweb.devpost.com/).
2. Implement and deploy a compliant website; verify it in a current browser.
3. Prepare the required materials and complete all required fields in the Devpost submission form.
4. Submit before 2027-01-11 17:00 CET; a saved draft alone is insufficient.
5. Maintain working public access through the judging period.

## Presentation, Demo or Interview

- Target a demo shorter than two minutes; judges need not view anything beyond that duration.
- Show real execution in a browser and include the participant's own explanation, not AI-generated narration.
- Upload publicly to YouTube and include its link in the entry.
- No mandatory live interview identified in the published materials.
- Suggested narrative (not an official requirement): problem, user workflow, agent execution, interoperability or infrastructure contribution, demonstrated benefit.

## Official Links & Documentation

- [Overview](https://cognizant-agenticweb.devpost.com/)
- [Rules](https://cognizant-agenticweb.devpost.com/rules)
- [Schedule](https://cognizant-agenticweb.devpost.com/details/dates)
- [Resources / FAQ](https://cognizant-agenticweb.devpost.com/resources)
- [World Wide Agentic Web initiative](https://worldwideagenticweb.org/)
- [Cognizant AI Lab: Open Agentic Web Challenge](https://www.cognizant.com/us/en/ai-lab/blog/open-agentic-web-challenge)
- [Cognizant AI Lab: What Is the World Wide Agentic Web?](https://www.cognizant.com/us/en/ai-lab/blog/world-wide-agentic-web)
- [Official repository](https://github.com/cognizant-ai-labs/agentic-web)
- [MVP specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md)
- [Community Slack](https://join.slack.com/t/openagenticwe-llj6028/shared_invite/zt-4gfqlwz2t-FTCfpZ8zWlbPGCLxDZ9rIQ)

## Additional Information

- Judging: 2027-01-11 10:00 PST through 2027-01-18 17:00 PST (11 January 19:00 CET through 19 January 02:00 CET).
- Expected winners announcement: around 2027-01-19 08:00 PST / 17:00 CET.
- Reference repository currently documents `build_network.mjs --check`, `serve_site.mjs` and `check_partner.mjs` under `skills/agentify-website/scripts/` (Node.js 22+). A dedicated conformance validator is announced for before the deadline; availability is not confirmed.
- Otari registration credits are limited according to the reference repository; availability and redemption are not guaranteed.
- Office hours / launch livestream timing is listed as TBC in the resources.
- Owner decisions pending: project idea, participation confirmation, architecture, model provider, deployment, license and data sources.
- Planning recommendation: prioritize conformance testing before feature expansion; test from a second origin if peer integration is included. This is a recommendation, not an extra contest rule.
- Sources checked: 2026-12-15. Recheck official rules, repository and specification before implementation and final submission.
