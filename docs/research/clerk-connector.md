# How should the Clerk connector work?

Ticket: [#9](https://github.com/iharsh02/orca/issues/9). Researched 2026-12-01 against clerk.com/docs, the Clerk Platform API OpenAPI spec (version `BETA`), Clerk's live OAuth discovery metadata, and the open-source Clerk CLI (`clerk/cli`).

This is about the Clerk **connector**, the user's own Clerk account used for the projects Orca builds. Orca's own sign-in is out of scope.

## Answer

Yes. A third party can create a Clerk application in the user's own Clerk workspace and get its keys. The documented, self-serve way is OAuth to **Clerk's remote MCP server** (`https://mcp.clerk.com/mcp`). Clerk documents it for third-party AI clients, and it runs on the Platform API.

- **What the user grants:** on Clerk's consent page the user signs in, picks up to 5 workspaces, and approves Platform API scopes (`applications:read`, `applications:manage`, `user:org:read`, and others). The token acts as that user and is capped by their workspace Role.
- **Creating the app:** the agent calls `create_application`. The response includes the Publishable Key. If the agent passes its own RSA public key, it also gets the Secret Key, encrypted to that key. Without the public key, no Secret Key is returned at all.
- **Tokens:** standard OAuth 2.1 with PKCE from `clerk.clerk.com`. It supports CIMD and dynamic client registration, so no partner approval is needed. Every grant includes a refresh token. Clerk's documented defaults are 1-day access tokens and 10-year refresh tokens. Orca stores the refresh token and refreshes server-side.
- **Limits:**
  - The underlying Platform API is a **private beta**.
  - A new app gets a development instance only. Development instances are capped at 100 users.
  - Production needs a domain the user owns, plus DNS records.
  - The MCP server can't reach unclaimed (accountless) apps.
- **Fallbacks:**
  1. **Accountless app (no Clerk connection needed).** `clerk init` in the sandbox provisions a real Clerk app with development keys. The user claims it later through a one-time claim URL. This replaced the old "keyless mode", which Clerk removed in August 2026.
  2. **Pasted keys.** The user pastes `pk_`/`sk_` keys from the Clerk Dashboard. This always works, including for production keys.

**Recommendation:** build the Clerk connector as an OAuth connection to Clerk's MCP server.

- Orca registers as a CIMD client and stores a refresh token per user.
- When a project needs auth, Orca's agent calls `create_application` with a per-project RSA public key. Inside the sandbox, it decrypts the Secret Key and writes `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` to the project's env.
- If the user hasn't connected Clerk, the agent runs accountless `clerk init` and shows the user the claim URL.
- Pasting keys is the last resort.
- Don't build on raw Platform API keys (beta-gated, workspace-wide, not per-user) or on a "managed workspace" partner setup (not self-serve).

## Findings

### The Platform API is what creates apps and returns keys

- The Platform API "is meant to be accessed by backend servers. Use this API if you need to manage resources of a workspace such as your Clerk applications, domains, and application transfers." ([API overview](https://clerk.com/docs/reference/api/overview))
- The spec says: "This API is currently in private beta. If you'd like access for your workspace, please fill out and submit our request form." Its version is `BETA`, and its base URL is `https://api.clerk.com/v1`, with paths under `/platform/...`. ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json))
- `POST /platform/applications` takes these fields:
  - `name`, which is required.
  - `domain` and `proxy_path`.
  - `environment_types`, which "defaults to `development`".
  - `template`, for example `b2b-saas`, `b2c-saas` or `waitlist`.

  It returns `application_id` and `instances[]`, each with `instance_id`, `environment_type`, `publishable_key` and `secret_key` / `encrypted_secret_key`. ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json))
- `GET /platform/applications` and `GET /platform/applications/{id}` accept `include_secret_keys=true`, so a Platform API caller can read the keys of existing apps. ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json))
- The `Clerk-Recipient-Public-Key` header changes how secret keys come back. "each `secret_key` that this response would have included is omitted and replaced with `encrypted_secret_key`, the unpadded base64url RSA-OAEP ciphertext". The ciphertext uses SHA-256 for OAEP and MGF1 and an empty label. The key must be RSA 2048–4096 with e=65537. "Publishable keys stay in plaintext." ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json))
- Other endpoints relevant to a connector:
  - instance config get/patch/put, with `dry_run`
  - `POST /platform/applications/{id}/instances`, which creates a production instance
  - domains and DNS checks
  - secret key rotation
  - application transfers
  - `POST /platform/accountless_applications/claim`

  ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json))
- Each endpoint needs specific scopes, for example "Requires the `applications:manage` scope." `GET /platform/me` reports `auth_strategy`, which is one of these:
  - `api_key`, for a Platform API key
  - `oat`, for an OAuth access token
  - `exchanged_token`, for an RFC 8693 exchanged token

  It also reports `subject` (the workspace), `actor` (the user) and `scopes`. For exchanged tokens, scopes are "capped to the user's current dashboard role". ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json))

### Clerk's MCP server is the documented third-party path

- Clerk describes it as "a remote Model Context Protocol (MCP) server that allows AI agents like Claude, Cursor, and GitHub Copilot to work with your Clerk account". Its tools can "Create and configure applications, manage users, ... and set up production instances in your Clerk workspaces." ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))
- **What the user grants.** Sign-in opens a browser where the user signs in to Clerk, can "Select the workspaces your agent can access, up to five", reviews the permissions and selects **Allow**. "The server acts as you in the workspaces you selected, and in each one it can only do what your workspace Role allows." ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))
- **Scopes requested** ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server)):
  - `user:org:read`
  - `applications:read`
  - `applications:manage`, which allows creating applications, creating production instances, and reading and changing instance config
  - `users:read` and `users:manage`
  - `organizations:read`
  - `application_domains:read` and `application_domains:manage`

  The live resource metadata also lists `application_logs:read` and `support_tickets:manage`. ([MCP protected-resource metadata](https://mcp.clerk.com/.well-known/oauth-protected-resource/mcp))
- **Keys.** `list_applications` and `create_application` return "each instance's Publishable Key". The Secret Key is returned only on creation. `create_application` and `create_production_instance` "accept an optional `recipient_public_key` parameter". The key "comes back encrypted to that public key; the plaintext never passes through the MCP server". "Without `recipient_public_key`, neither tool returns a Secret Key." "No other tool returns Secret Keys". ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))
- **Getting keys for an existing app.** For an app that already exists, the documented route is `clerk env pull` (CLI) or adding a new key in the Dashboard. ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server)) The raw Platform API can return them with `include_secret_keys=true` (see above).
- **Third-party clients.** The claude.ai setup says "Under **OAuth client**, make sure **Use Claude's published identity** is selected". That is a CIMD client identity owned by a third party, not by Clerk. Any client works if it supports OAuth sign-in for MCP servers. ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))
- **Revoking or changing the grant.** "To add or remove workspaces, sign out of the Clerk MCP server in your AI client, then connect again". If a permission is missing, sign out and connect again. ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))
- **Transport.** "Clerk's MCP server only supports Streamable HTTP transport". ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))

### OAuth: issuer, registration, token lifetimes and refresh

- The MCP server's authorization server is `https://clerk.clerk.com`. ([MCP protected-resource metadata](https://mcp.clerk.com/.well-known/oauth-protected-resource/mcp))
- The metadata at `clerk.clerk.com` advertises the following ([authorization server metadata](https://clerk.clerk.com/.well-known/oauth-authorization-server)):
  - `authorization_endpoint`, `token_endpoint`, `revocation_endpoint` and `registration_endpoint` (`/oauth/register`)
  - `client_id_metadata_document_supported: true`
  - grant types `authorization_code`, `refresh_token` and `urn:ietf:params:oauth:grant-type:token-exchange`
  - PKCE `S256`
  - the Platform scopes in `scopes_supported`
- In Clerk's OAuth implementation, a CIMD client uses "an HTTPS metadata-document URL as its `client_id`". "CIMD clients always use ... PKCE with the `S256` method and always show the OAuth consent screen." ([How Clerk implements OAuth](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth))
- Clerk recommends preferring CIMD over dynamic client registration. ([How Clerk implements OAuth](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth))
- Lifetimes are documented as defaults of Clerk's OAuth implementation ([How Clerk implements OAuth](https://clerk.com/docs/guides/configure/auth-strategies/oauth/how-clerk-implements-oauth)):
  - "OAuth access tokens expire **after 1 day**."
  - "Refresh tokens expire **after 10 years**. Clerk issues a refresh token on every authorization code grant and includes `offline_access` in the granted scopes".
  - Authorization codes expire after 10 minutes.
- The Clerk CLI is itself an OAuth client of `clerk.clerk.com` (`client_id` `x7Fzlnxuu5I6UUa4`). It uses the access token on the Platform API and refreshes it with `grant_type=refresh_token`. ([CLI environment.ts](https://github.com/clerk/cli/blob/main/packages/cli-core/src/lib/environment.ts), [CLI token-exchange.ts](https://github.com/clerk/cli/blob/main/packages/cli-core/src/lib/token-exchange.ts))
- Revocation: "Revoking a refresh token invalidates that token". A JWT access token "stays valid until it expires" because the server refuses to revoke JWT access tokens. ([CLI token-exchange.ts](https://github.com/clerk/cli/blob/main/packages/cli-core/src/lib/token-exchange.ts), [CLI auth README](https://github.com/clerk/cli/blob/main/packages/cli-core/src/commands/auth/README.md))
- A raw Platform API key also exists. The CLI reads it from `CLERK_PLATFORM_API_KEY` and "uses that key before any saved sign-in". ([CLI auth README](https://github.com/clerk/cli/blob/main/packages/cli-core/src/commands/auth/README.md)) Access is through the private-beta request form ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json)). A key belongs to the workspace, not to a user's grant, so it doesn't fit a per-user connector.

### Fallback 1: accountless apps, now the "keyless" replacement

- The Core 3 changelog carries an August 2026 note: "Keyless mode has been removed. For supported frameworks, the current no-account flow is `clerk init`, which provisions an accountless application and writes development keys for you." ([Core 3 changelog](https://clerk.com/changelog/2026-03-03-core-3))
- `clerk init` "needs no Clerk account: it provisions a claimable application and writes temporary development keys". Supported frameworks are Next.js, React Router, Astro, Nuxt and TanStack Start. "The app stays unclaimed until the user runs `npx -y clerk@latest auth login`". "The Clerk MCP server can't reach an unclaimed app". "The app must be claimed before changing these settings". ([Set up your Clerk account](https://clerk.com/docs/getting-started/quickstart/setup-clerk))
- "Unclaimed applications and development keys are not production-ready." To go to production, the user claims the app and then runs `clerk deploy`. ([Accountless setup blog](https://clerk.com/blog/accountless-setup-clerk-init-nextjs))
- **How it works under the hood.** The CLI calls an unauthenticated `POST https://api.clerk.com/v1/accountless_applications`, which returns `publishable_key`, `secret_key` and `claim_url`. ([CLI keyless.ts](https://github.com/clerk/cli/blob/main/packages/cli-core/src/lib/keyless.ts)) This endpoint is not in the public Backend API reference; the published BAPI spec has no `accountless` path ([BAPI spec](https://clerk.com/docs/reference/spec/bapi/latest.json)). The JS SDK wraps it ([AccountlessApplicationsAPI.ts](https://github.com/clerk/javascript/blob/main/packages/backend/src/api/endpoints/AccountlessApplicationsAPI.ts)). Treat it as an internal endpoint and go through `clerk init`, not a direct call.
- **Claiming.** There are two ways to claim:
  - The claim URL is a one-time link that opens the Dashboard claim page. "A keyless app belongs to no account yet ... The only page that reliably exists for it is the one-time claim link" ([CLI keyless-claim.ts](https://github.com/clerk/cli/blob/main/packages/cli-core/src/commands/open/keyless-claim.ts)).
  - An authenticated caller can claim with `POST /platform/accountless_applications/claim` and the "single-use claim token" ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json)).

  Claim tokens expire; the CLI handles "404: claim token expired" ([CLI auth README](https://github.com/clerk/cli/blob/main/packages/cli-core/src/commands/auth/README.md)). The expiry period is not documented.
- An accountless app can't be claimed into a workspace managed by an integration provider (Vercel Marketplace, Stripe). The error is `accountless_application_managed_workspace`. ([Platform API errors](https://clerk.com/docs/guides/development/errors/platform-api))

### Fallback 2: the user pastes keys

- Keys are per instance and live on the Dashboard's API keys page. In production, the docs tell agents to have the user run `clerk env pull --instance prod --print` "in their own terminal, not through your session, so the keys stay out of your transcript". ([Deploy to production](https://clerk.com/docs/guides/development/deployment/production))

### Limits that affect the connector

- "Development instances are capped at 100 users." ([Instances / Environments](https://clerk.com/docs/guides/development/managing-environments))
- Production requires the following ([Deploy to production](https://clerk.com/docs/guides/development/deployment/production)):
  - "a domain you own" and the ability to add DNS records
  - your own OAuth credentials for social providers
- `create_production_instance` "can't be undone, so the tool requires `confirm: true`". ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))
- The Platform API error index includes `quota_exceeded` (403) and "Too many requests" (429). No numeric rate limits or per-workspace app limits are published. ([Platform API errors](https://clerk.com/docs/guides/development/errors/platform-api))
- In the MCP server, if one connection covers several workspaces, each request must name a workspace. ([Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server))

### Partner routes considered and rejected

- **Managed workspaces.** Integration providers (Vercel Marketplace, Stripe) can run "managed" workspaces where "Applications ... are provisioned by the provider". ([Platform API errors](https://clerk.com/docs/guides/development/errors/platform-api)) No self-serve docs exist for becoming such a provider.
- **Vercel Marketplace.** Through the marketplace, Vercel provisions a Clerk account and application for the user and "automatically sync[s] your Clerk API keys to your Vercel project's environment variables". The trade-offs:
  - Apps created there "cannot be deleted from the Clerk Dashboard".
  - "Existing Clerk applications cannot be connected to or moved to be managed by the Clerk Integration."
  - Billing goes through Vercel.

  ([Vercel Marketplace](https://clerk.com/docs/guides/development/integrations/platforms/vercel-marketplace))
- **Application transfers.** Orca could create apps in its own workspace and hand each one over through `POST /platform/applications/{id}/transfers`. The user redeems a code at `dashboard.clerk.com/apps/transfer?code=...` within 24 hours. ([Platform API spec](https://clerk.com/docs/reference/spec/platform/latest.json)) Transfers keep keys and settings unchanged ([Manage your workspace](https://clerk.com/docs/guides/dashboard/overview)). But this route needs Orca's own beta Platform API key and makes Orca the interim owner of user apps. It is strictly worse than OAuth.

## Open questions

- **Direct Platform API calls.** Can an Orca CIMD/DCR client call `api.clerk.com/v1/platform/*` directly with its `clerk.clerk.com` access token, rather than only through `mcp.clerk.com`? The `oat` auth strategy and the CLI suggest yes, but third-party direct use isn't documented, and the "private beta" gate may apply. This doesn't block the MCP route.
- **Lifetimes on `clerk.clerk.com`.** Do the 1-day access and 10-year refresh lifetimes apply to `clerk.clerk.com`'s tokens for the MCP resource? They are documented as Clerk defaults, not for this specific instance.
- **Conflicting docs on secret keys.** [Set up your Clerk account](https://clerk.com/docs/getting-started/quickstart/setup-clerk) says the MCP server "never returns secret keys", while [Clerk MCP server](https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server) and the Platform spec document encrypted Secret Key return. The newer, more specific page is assumed to be correct. A spike should confirm.
- **Server-side MCP use.** Is Clerk fine with a hosted SaaS holding long-lived MCP refresh tokens for many users? The docs don't forbid it. Worth asking Clerk before launch.
- **Accountless limits.** How long does an unclaimed accountless app and its claim token last, and are there per-IP or rate limits on creating them? Neither is documented.
- **Accountless in a sandbox.** In agent mode, does `clerk init` in a headless sandbox always pick accountless, and print the claim URL somewhere Orca can show the user? The CLI README says agent-mode runs default to accountless when unauthenticated. ([CLI init README](https://github.com/clerk/cli/blob/main/packages/cli-core/src/commands/init/README.md))
