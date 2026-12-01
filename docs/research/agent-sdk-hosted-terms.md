# Running the Claude Agent SDK on Orca's own API key for a hosted product

Research for issue #3. All sources were read on 2026-12-01. Quotes are verbatim from the linked page.

## Answer

**Probably yes, with one unresolved conflict that should be settled in writing with Anthropic before Orca commits to a credits model.**

- The Agent SDK docs say plainly that using the SDK "to power products and services that you make available to your own customers and end users" is governed by the Commercial Terms, and that developers must authenticate with an API key (Claude Console, Bedrock, Google Cloud, Foundry or Claude Platform on AWS). The Commercial Terms grant permission to power products for "its own customers and end users".
- **Offering claude.ai / Claude Code subscription login to Orca users is ruled out** unless Anthropic approves it. Orca may also not collect, store or proxy Claude.ai credentials or session tokens.
- **The conflict:** Claude Code's legal page has a separate rule for products that preinstall or run Claude Code "in hosted sandboxes or other agent infrastructure". Under that rule each end user must bring their own Anthropic credential, and the product "may not pay for, resell, or intermediate Claude usage on their end users' behalf". The Agent SDK works by spawning the Claude Code binary. Read literally, an Orca sandbox that runs the SDK could fall under this rule, which would rule out Orca paying for Claude usage from its own key and selling credits for it. The docs do not reconcile the two statements. My reading is that the Claude Code rule targets products that expose Claude Code itself to end users, and that the Agent SDK statement governs a product that builds its own agent on the SDK. That reading is an inference, not something the docs state.
- Design constraints regardless of the answer: Anthropic rate limits and the monthly spend cap are per organization, so all Orca users share them; the product must not be branded "Claude Code"; the UI must disclose that users are talking to AI and that outputs may be inaccurate; Orca is responsible for everything its agent does through tools.

## Findings

### 1. The Agent SDK may power a paid product, under the Commercial Terms, with API-key auth

- The Agent SDK overview: "Use of the Claude Agent SDK is governed by Anthropic's Commercial Terms of Service, including when you use it to power products and services that you make available to your own customers and end users, except to the extent a specific component or dependency is covered by a different license as indicated in that component's LICENSE file." ([Agent SDK overview, License and terms](https://code.claude.com/docs/en/agent-sdk/overview#license-and-terms))
- Commercial Terms A.1: "Subject to these Terms, Anthropic gives Customer permission to use the Services, including to power products and services Customer makes available to its own customers and end users ("Users")." The page shows "Effective Jun 17, 2025". ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms))
- Claude Code legal page, on authentication: "Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use))
- The same page says the restriction "does not restrict how customers provision and manage their own API keys or third-party inference provider credentials — for example, configuring an API key in a development environment, secrets manager, or machine image for use by the customer's own authorized users — provided the resulting usage is billed to the key owner under their agreement with Anthropic (or the applicable provider) and is not resold or intermediated as described above." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use))
- Supported auth methods for the SDK are `ANTHROPIC_API_KEY`, Amazon Bedrock (`CLAUDE_CODE_USE_BEDROCK=1`), Claude Platform on AWS (`CLAUDE_CODE_USE_ANTHROPIC_AWS=1`), Google Cloud's Agent Platform (`CLAUDE_CODE_USE_VERTEX=1`) and Microsoft Foundry (`CLAUDE_CODE_USE_FOUNDRY=1`). ([Agent SDK quickstart, Set your API key](https://code.claude.com/docs/en/agent-sdk/quickstart))
- Package licensing: the TypeScript SDK `@anthropic-ai/claude-agent-sdk` (version 0.3.333 on npm on 2026-12-01) is "© Anthropic PBC. All rights reserved. Use is subject to Anthropic's Commercial Terms of Service." ([TypeScript SDK LICENSE.md](https://github.com/anthropics/claude-agent-sdk-typescript/blob/main/LICENSE.md)). The Python SDK is MIT licensed ([Python SDK LICENSE](https://github.com/anthropics/claude-agent-sdk-python/blob/main/LICENSE)). Both bundle a native Claude Code binary ([quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart)).

### 2. Claude.ai / Claude Code subscription login for Orca users is ruled out

- "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead." ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview); the same note is on the [quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart))
- "OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use))
- "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use))
- "Anthropic reserves the right to take measures to enforce these restrictions and may do so without prior notice." ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use))
- "Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent SDK." ([Legal and compliance, Acceptable use](https://code.claude.com/docs/en/legal-and-compliance#acceptable-use))

The one carve-out is for a platform that hosts the **unmodified Claude Code binary** and lets the end user sign in with their own subscription through Anthropic's flow ([Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)). That is a "bring your own Claude" product, not Orca's credits model.

### 3. The conflicting rule for products that run Claude Code in hosted sandboxes

From [Legal and compliance, "Can customers offer Claude Code in their products?"](https://code.claude.com/docs/en/legal-and-compliance#can-customers-offer-claude-code-in-their-products):

> Unless we've mutually agreed otherwise, preinstalling or running Claude Code in your products or services (e.g. in hosted sandboxes or other agent infrastructure) requires agreeing to our Commercial Terms of Service and complying with the conditions below:
>
> - **The Claude Code binary must not be modified.** Claude Code must be installed and run as published by Anthropic, and customers may not remove, disable, or restrict any authentication method built into it (including methods that permit signing in with a Claude account or the user's own API key).
> - **Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf.** Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential (Amazon Bedrock, Google Cloud's Agent Platform, Microsoft Foundry). That usage is billed directly to the end user under their own agreement with Anthropic or, for third-party inference providers, with the applicable provider.

Why this matters for Orca:

- The Agent SDK "runs the Claude Code binary" ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)) and "spawns and supervises a `claude` CLI subprocess" ([Hosting](https://code.claude.com/docs/en/agent-sdk/hosting)). Orca plans one cloud sandbox per project, which matches the rule's own example, "hosted sandboxes or other agent infrastructure".
- If the rule applies, Orca cannot pay for Claude usage from its own key and sell credits for it. Each Orca user would have to bring their own Anthropic key or cloud-provider credential.
- Commercial Terms D.4 separately bars reselling: "Customer may not and must not attempt to (a) access the Services to build a competing product or service, including to train competing AI models or resell the Services except as expressly approved by Anthropic" ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms)).

Against that, the Agent SDK pages say the SDK may power products for "your own customers and end users" under the Commercial Terms with an API key, and they never say end users must bring their own credentials ([overview](https://code.claude.com/docs/en/agent-sdk/overview#license-and-terms), [quickstart](https://code.claude.com/docs/en/agent-sdk/quickstart)). The Hosting page says to supply `ANTHROPIC_API_KEY` "from your secret manager". Its multi-tenant isolation example spreads `...process.env` "to keep inherited variables like `PATH` and `ANTHROPIC_API_KEY`" into each tenant's session, so one operator key serves every tenant ([Hosting, Auth and secrets and Multi-tenant isolation](https://code.claude.com/docs/en/agent-sdk/hosting#multi-tenant-isolation)). It lists "a site builder that hosts a per-user editable site" as an example workload ([Hosting, Long-running sessions](https://code.claude.com/docs/en/agent-sdk/hosting#long-running-sessions)). Both only make sense if a product operator may run SDK agents for many end users on its own key.

**Inference, not stated by Anthropic:** the "offer Claude Code" rule is aimed at products whose end users use Claude Code itself, for example a hosted dev box with Claude Code preinstalled. A product that builds its own agent on the SDK, under its own branding, is covered by the Agent SDK statements. If that reading is wrong, Orca's credits model does not work without Anthropic's agreement. Both rules start with "Unless we've mutually agreed otherwise", so a written agreement settles it either way.

### 4. Rate limits and spend caps (Claude API, first party)

From [Rate limits](https://platform.claude.com/docs/en/api/rate-limits):

- "Limits are set at the organization level." All Orca users' runs draw on Orca's single organization unless Orca uses several organizations or providers.
- Limits are per model class in RPM, ITPM and OTPM, using a token bucket. "The API's default ITPM rate limits count only uncached input tokens", so prompt caching raises effective throughput.
- New organizations "may start in the Evaluation tier, with limits below the standard limits shown on this page".
- Monthly spend caps: Start $500, Build $1,000, Scale $200,000. The Custom tier has no cap. At the cap, "API usage pauses until 00:00 UTC on the first day of the next month, unless you request a higher limit sooner". The 429 that results has no `retry-after` header and has `error_code` `enforced_spend_limit_reached`.
- Start tier example limits: Claude Opus 5.5 and Claude Sonnet 5.5 are each 4,000 RPM, 2,000,000 ITPM, 400,000 OTPM. Scale tier: 13,000 RPM, 10,000,000 ITPM, 2,000,000 OTPM.
- Ramp limits: "After a sharp increase in usage, requests can return a 429 error even while you're under your ITPM and OTPM rate limits"; the error code is `ramp_limit_exceeded`.
- Workspaces can carry lower spend and rate limits than the organization, and "Organization-wide limits always apply, even if workspace limits add up to more."
- Higher limits: "Request tier increase" in the Console, or contact sales for the Custom tier.
- The Hosting page lists a known limitation: "Large parallel-subagent fanouts can hit rate limits" ([Hosting, Known limitations](https://code.claude.com/docs/en/agent-sdk/hosting#known-limitations)).

### 5. Branding

From [Agent SDK overview, Branding guidelines](https://code.claude.com/docs/en/agent-sdk/overview#branding-guidelines):

- "use of Claude branding is optional."
- Allowed: "Claude Agent" (preferred for dropdown menus), "Claude" when within a menu already labeled "Agents", "{YourAgentName} Powered by Claude".
- Not permitted: "Claude Code" or "Claude Code Agent", and "Claude Code-branded ASCII art or visual elements that mimic Claude Code".
- "Your product should maintain its own branding and not appear to be Claude Code or any Anthropic product."

From [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance#can-customers-offer-claude-code-in-their-products): you "can't use the Claude Code or Anthropic names or logos as part of your own product, feature, or company name, in your own logo, or in a way that suggests Anthropic built, endorses, or is partnered with your product". Other use needs written permission under the [Trademark Guidelines](https://www.anthropic.com/legal/trademark-guidelines).

### 6. Usage Policy and other Commercial Terms obligations

- Commercial Terms D.2: "Customer and its Users may only use the Services in compliance with these Terms, including (a) the Usage Policy ..., (b) our policy on the countries and regions Anthropic currently supports ("Supported Regions Policy") and (c) our Service Specific Terms". Customer "must cooperate with reasonable requests for information from Anthropic to support compliance with its Usage Policy, including to verify Customer's identity and use of the Services." ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms))
- Commercial Terms D.3: "Customer acknowledges, and must notify its Users, that factual assertions in Outputs should not be relied upon without independently checking their accuracy". ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms))
- Commercial Terms D.5: "Customer is responsible for all activity under its account." ([Commercial Terms](https://www.anthropic.com/legal/commercial-terms))
- Usage Policy (page shows "Effective Nov 12, 2026"): "All consumer-facing chatbots or AI agents that communicate directly with external users must disclose to users that they are interacting with AI rather than a human. This disclosure must be provided at a minimum at the beginning of each chat session or in the product interface. The disclosure does not need to identify Anthropic, Claude, or the model used." ([Usage Policy](https://www.anthropic.com/legal/aup))
- Usage Policy on agents: "Users are responsible for ensuring that agents they build or deploy, including actions those agents take through tools, browsers, or connected systems, comply with this Usage Policy." This covers the agent's actions in users' GitHub, Supabase, Vercel and Clerk accounts. ([Usage Policy](https://www.anthropic.com/legal/aup))
- The Usage Policy prohibits creating malware and phishing content, including websites that mimic legitimate webpages ([Usage Policy](https://www.anthropic.com/legal/aup)). Orca builds and deploys websites for arbitrary users, so it needs some abuse screening.

### 7. Hosting guidance that shapes the design

From [Hosting the Agent SDK](https://code.claude.com/docs/en/agent-sdk/hosting):

- One session is one `claude` subprocess with local state. The suggested starting point is "1 GiB RAM, 5 GiB disk, and 1 CPU per agent".
- To keep Orca's key out of the user's sandbox: "set `ANTHROPIC_BASE_URL` to route model calls through a proxy that injects the key outside the container". Tool credentials should also be injected by an egress proxy, not placed in the agent environment.
- For multi-tenant isolation: `settingSources: []`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, a per-tenant `CLAUDE_CONFIG_DIR`, a per-tenant `cwd`, and per-tenant `SessionStore` locations.
- "No top-level session timeout": bound runs with `maxTurns`.
- "Anthropic token cost typically dominates container infrastructure cost by an order of magnitude or more."
- Anthropic also offers [Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview), where Anthropic hosts the agent loop. It is an alternative to self-hosting the SDK, but it was not evaluated here.

## Open questions and uncertainties

1. **The main open question: does the "offer Claude Code in your products" rule apply to an SDK-built agent running in hosted sandboxes?** The rule's wording and the SDK's architecture suggest it could. The Agent SDK pages suggest it does not. Only Anthropic can settle this. Ask sales ([contact sales](https://www.anthropic.com/contact-sales)) for written confirmation that Orca may run SDK agents in per-project sandboxes on Orca's own API key and charge users for credits.
2. **Credits versus "resell".** Commercial Terms D.4 bars reselling the Services without approval. Pricing credits as Orca product usage (project builds and runs), not as Claude tokens at a markup, is probably safer, but this is a judgement, not something the terms state. Include it in the same question to Anthropic.
3. **Bedrock, Google Cloud and Foundry.** On those providers, the provider's own terms and quotas apply ([Legal and compliance, Commercial agreements](https://code.claude.com/docs/en/legal-and-compliance#commercial-agreements)). Whether the "offer Claude Code" rule binds a product that runs only through a cloud provider was not researched.
4. **Supported Regions Policy.** D.2 makes Orca's Users subject to it, which may mean Orca has to geo-restrict sign-up. The country list itself was not reviewed.
5. **Service Specific Terms** were not reviewed.
6. **Evaluation-tier limits** for a new organization are not published. They are visible only in the Console after the organization is created.
7. **The "no claude.ai login" rule binds the existing CLI too.** `apps/cli/README.md` says sprat "uses your own Claude Code login". That falls under the carve-out only if sprat counts as ordinary individual use of the user's own subscription. Whether that holds for a distributed third-party agent built on the SDK was not settled here. The SDK note "does not allow third party developers to offer claude.ai login ... for their products, including agents built on the Claude Agent SDK" points against it.
