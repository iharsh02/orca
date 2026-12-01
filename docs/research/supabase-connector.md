# Supabase connector

Ticket: [#7](https://github.com/iharsh02/orca/issues/7), part of the map [#2](https://github.com/iharsh02/orca/issues/2). Researched 2026-12-01 against supabase.com/docs, the Management API reference and its OpenAPI spec (`https://api.supabase.com/api/v1-json`).

## Answer

Register one Supabase **OAuth app** for Orca and run the authorization-code flow with PKCE from the API. Store the access and refresh tokens encrypted per Orca user, and the organization they authorized. All project work then goes through the **Management API** with that token:

1. `POST /v1/projects` creates the project in the user's organization. Orca generates the database password and stores it encrypted, because it cannot be read back later.
2. Poll `GET /v1/projects/{ref}/health` until the services are `ACTIVE_HEALTHY`.
3. `POST /v1/projects/{ref}/database/migrations` applies each migration the user approves. It records the migration in `supabase_migrations` and rolls back on failure.
4. Read keys with `GET /v1/projects/{ref}/api-keys?reveal=true`, and create `publishable` and `secret` keys if the project has none. The project URL is `https://<ref>.supabase.co`.

Configure these scopes on the app: Organizations read, Projects read and write, Database read and write, and Secrets read and write. Before creating a project, Orca should check the organization's plan and warn about two limits: Free plans allow two active free projects per user, and every project on a paid plan adds compute cost. Free projects also pause after about 7 days of low activity.

The rejected alternative is "Supabase for Platforms": Orca owns the organization and the user claims the project later. It contradicts the requirement that the project is created in the user's account, and Orca would pay for compute.

## Findings

### What the user grants

- An OAuth app is created in the dashboard under an organization's settings, in the **OAuth Apps** tab. [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)
- Scopes are set on the OAuth app itself. The `scope` query parameter on the authorize URL is deprecated. Changing scopes later means existing users must re-authorize before the new scopes apply. [oauth-scopes](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/oauth-scopes), [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)
- Scopes come in Read and Write variants per area: Auth, Database, Domains, Edge Functions, Environment, Organizations, Projects, Rest, Secrets and Storage. Organizations Write grants nothing ("N/A"). [oauth-scopes](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/oauth-scopes)
- Each endpoint's required scope is in the OpenAPI spec as `x-oauth-scope` [(spec)](https://api.supabase.com/api/v1-json):

  | Orca needs | Endpoint | Scope |
  | --- | --- | --- |
  | List the user's organizations | `GET /v1/organizations` | `organizations:read` |
  | Read an organization's plan | `GET /v1/organizations/{slug}` | `organizations:read` |
  | List regions | `GET /v1/projects/available-regions` | `organizations:read` |
  | Create a project | `POST /v1/projects` | `projects:write` |
  | Read a project or its health | `GET /v1/projects/{ref}`, `GET /v1/projects/{ref}/health` | `projects:read` |
  | Apply a migration | `POST /v1/projects/{ref}/database/migrations` | `database:write` |
  | List applied migrations | `GET /v1/projects/{ref}/database/migrations` | `database:read` |
  | Run raw SQL | `POST /v1/projects/{ref}/database/query` | `database:write` |
  | Read API keys | `GET /v1/projects/{ref}/api-keys` | `secrets:read` |
  | Create API keys | `POST /v1/projects/{ref}/api-keys` | `secrets:write` |

- The authorize URL takes an optional `organization_slug` that "will pre-select the organization for the user". This implies the user picks one organization on the consent screen. [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)
- The token response includes `project_refs`, the "Project refs the token is limited to. `null` means all projects.", and `scope`, "Space-delimited scopes granted to the token". [(spec, `POST /v1/oauth/token`)](https://api.supabase.com/api/v1-json)
- The guide still says OAuth tokens give "full access to the Management API on behalf of the user". Its "Current limitations" section says "Only some features are available until we roll out fine-grained access control." The scopes page is the newer and more specific source. [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)

### The OAuth flow

- Authorize: redirect to `https://api.supabase.com/v1/oauth/authorize` with `client_id`, `redirect_uri`, `response_type=code` and `state`. `redirect_uri` and `state` together must not exceed 4kB. PKCE is "strongly recommend[ed]" (`code_challenge` with `code_challenge_method=S256`). [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)
- Token: `POST https://api.supabase.com/v1/oauth/token` as `application/x-www-form-urlencoded`, with `grant_type=authorization_code`, `code`, `redirect_uri` and `code_verifier`. The client authenticates with HTTP Basic using `client_id:client_secret`. [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)
- Dynamic redirect URLs, such as per-environment ones, are handled by encoding the final redirect in `state`. [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration#handling-dynamic-redirect-urls)
- Supabase publishes a reference implementation in Deno. [connect-supabase example](https://github.com/supabase/supabase/tree/master/examples/edge-functions/supabase/functions/connect-supabase)
- The authorize, token and revoke endpoints are marked **Beta** in the spec, and authorize and revoke are also called "experimental". [(spec)](https://api.supabase.com/api/v1-json)

### Token lifetime, refresh and revocation

- OAuth tokens "are short-lived and tied to specific scopes". [Management API introduction](https://supabase.com/docs/reference/api/introduction)
- No documented page gives a number. The token response carries `expires_in` (required), `access_token`, `refresh_token` and `token_type: Bearer`. [(spec)](https://api.supabase.com/api/v1-json)
- Refresh: call the same `POST /v1/oauth/token` with `grant_type=refresh_token` and the `refresh_token`. [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration#refreshing-an-access-token), [(spec)](https://api.supabase.com/api/v1-json)
- If the user revokes access, the refresh fails and access tokens "will stop working". Callers must handle HTTP 401 on every call. [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration#refreshing-an-access-token)
- Revocation from Orca's side: `POST /v1/oauth/revoke` with JSON `{client_id, client_secret, refresh_token}` returns 204. It "Revoke[s] oauth app authorization and it's corresponding tokens". [(spec)](https://api.supabase.com/api/v1-json), [v1-revoke-token](https://supabase.com/docs/reference/api/v1-revoke-token)

### Creating a project

- `POST /v1/projects` requires `name`, `organization_slug` and `db_pass`. `region_selection` takes either a specific region or a smart group (`americas`, `emea`, `apac`). Omitting `desired_instance_size` "default[s] to the smallest possible size". `db_sql` runs up to 1 KiB of initial SQL. `plan` is deprecated and ignored, because the plan is set on the organization. [(spec)](https://api.supabase.com/api/v1-json)
- The 201 response returns `ref` and `status`, and `status` starts as `COMING_UP`. [(spec)](https://api.supabase.com/api/v1-json)
- A 402 means "The instance size is not available on the organization plan, or the organization has overdue invoices". [(spec)](https://api.supabase.com/api/v1-json)
- Supabase recommends a unique, very secure password per database, stored encrypted, because "there is no way to programmatically change the password". It also recommends smart region selection, and polling `GET /v1/projects/{ref}/health` until the service you need is `ACTIVE_HEALTHY`. [supabase-for-platforms](https://supabase.com/docs/guides/integrations/supabase-for-platforms#launching-projects)
- "you cannot retrieve the database password via the management API". [build-a-supabase-oauth-integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration#pre-fill-database-connection-details)

### Applying migrations

- `POST /v1/projects/{ref}/database/migrations` takes the body `{query, name?, rollback?}` and an optional `Idempotency-Key` header, "A unique key to ensure the same migration is tracked only once". It returns 500 "Failed to apply database migration". [(spec)](https://api.supabase.com/api/v1-json), [v1-apply-a-migration](https://supabase.com/docs/reference/api/v1-apply-a-migration)
- This endpoint "will automatically create a migration inside the `supabase_migrations` schema and run the migration. If the schema migration fails, the changes will be rolled back." [supabase-for-platforms](https://supabase.com/docs/guides/integrations/supabase-for-platforms#make-database-changes)
- `GET /v1/projects/{ref}/database/migrations` lists the applied versions. Related endpoints can upsert an entry without applying it, roll back, and patch history. [(spec)](https://api.supabase.com/api/v1-json)
- Supabase recommends that platforms make changes on a `DEV` branch (`POST /v1/projects/{ref}/branches`) and merge them (`POST /v1/branches/{ref}/merge`). Branching needs the Environment scope. Restore points are limited to "select customers". [supabase-for-platforms](https://supabase.com/docs/guides/integrations/supabase-for-platforms#development-workflow)

### Project URL and keys

- The project's own URL is `https://<project-ref>.supabase.co`. [Management API introduction](https://supabase.com/docs/reference/api/introduction)
- Supabase's MCP server builds the URL the same way. [supabase-mcp api-platform.ts](https://github.com/supabase-community/supabase-mcp/blob/main/packages/mcp-server-supabase/src/platform/api-platform.ts)
- The project resource has no URL field. It has only `database.host`. [(spec, `GET /v1/projects/{ref}`)](https://api.supabase.com/api/v1-json)
- `GET /v1/projects/{ref}/api-keys?reveal=true` returns keys typed `legacy`, `publishable` or `secret`. [(spec)](https://api.supabase.com/api/v1-json)
- Supabase is moving away from `anon` and `service_role` keys. If the response has no `publishable` and `secret` keys, create them with two `POST /v1/projects/{ref}/api-keys` calls. [supabase-for-platforms](https://supabase.com/docs/guides/integrations/supabase-for-platforms#recommended-api-keys)
- Secret keys (`sb_secret_...`) bypass Row Level Security and belong in backend code only. [api-keys](https://supabase.com/docs/guides/api/api-keys)

### Rate limits

- The standard limit is 120 requests per minute, "Per user, per project or organization, per endpoint". When it is exceeded, all calls return 429 for the rest of the minute. [Management API introduction](https://supabase.com/docs/reference/api/introduction)
- `POST /v1/projects` counts against the organization. Calls with no project or organization, such as `GET /v1/projects` and `GET /v1/organizations`, count against the "user". [Management API introduction](https://supabase.com/docs/reference/api/introduction)
- For OAuth, "the limit applies to the app, shared by everyone calling through it". The tracking key is the OAuth App ID plus the scope and the endpoint. [Management API introduction](https://supabase.com/docs/reference/api/introduction)
- `POST /v1/projects/:ref/database/migrations` allows "120 requests" over a "3 minutes" duration, because "Database migrations may require more processing time". [Management API introduction](https://supabase.com/docs/reference/api/introduction)
- Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` (seconds). Supabase recommends exponential backoff after a 429. [Management API introduction](https://supabase.com/docs/reference/api/introduction)

### Free-tier and billing limits

- Free Plan: "You are granted two free projects. The project limit applies across all organizations where you are an Owner or Administrator." "Paused projects do not count towards your free project limit." [billing-on-supabase](https://supabase.com/docs/guides/platform/billing-on-supabase#free-plan)
- The plan is set per organization, and Free and paid projects cannot be mixed in one organization. [billing-on-supabase](https://supabase.com/docs/guides/platform/billing-on-supabase#organization-based-billing)
- `GET /v1/organizations/{slug}` returns `plan`. [(spec)](https://api.supabase.com/api/v1-json)
- Paid plans: "Each project you launch increases your monthly Compute costs." Paid plans include $10 per month in Compute Credits, which covers one Micro or Nano project. Paid organizations cannot launch Nano instances. [billing-on-supabase](https://supabase.com/docs/guides/platform/billing-on-supabase#compute-costs-for-projects), [compute](https://supabase.com/docs/guides/platform/manage-your-usage/compute)
- Supabase pauses Free Plan projects "that show low activity over a 7-day period". It emails the owner a warning about a week before and again on pausing. A paused project can be restored from the dashboard for up to 1 year. Paid projects are never paused. [free-project-pausing](https://supabase.com/docs/guides/platform/free-project-pausing)

### The alternative: Supabase for Platforms and the claim flow

- In this model Orca owns the Supabase organization, creates projects there with its own token, and lets the user claim a project later through `GET /v1/oauth/authorize/project-claim`. The project then transfers to the user's organization, and Orca keeps access through its OAuth app. [supabase-for-platforms](https://supabase.com/docs/guides/integrations/supabase-for-platforms#claim-flow)
- Orca would pay for compute in this model. Scale-to-zero Nano pricing is only for "select customers". [supabase-for-platforms](https://supabase.com/docs/guides/integrations/supabase-for-platforms#nano-compute-instance)

## Open questions

- **The real token lifetime and whether refresh tokens rotate.** No page documents either, so Orca should read `expires_in` from each response and always store the newest `refresh_token` it gets back.
- **Whether one grant covers exactly one organization.** The `organization_slug` "pre-select" wording and the claim flow ("Create a new Supabase Organization or select an existing one") suggest one organization per grant. No page states it. Test this with a real OAuth app before building organization pickers.
- **The shared app-wide limit on user-scoped calls.** For OAuth apps, user-scoped calls such as `GET /v1/organizations` appear to share a single bucket of 120 requests per minute across all Orca users. Cache them instead of calling them on every request.
- **Applying migrations to new projects.** Should Orca use the migrations endpoint directly, or the DEV branch and merge workflow Supabase recommends for platforms? Each preview branch is billed for its own compute, starting at $0.01344 per hour on Micro, and the spend cap does not cover branches ([branching pricing](https://supabase.com/docs/guides/deployment/branching/pricing)). Direct migrations, each approved by the user, look like the simpler start for brand-new projects.
- **Whether new projects already have `publishable` and `secret` keys.** If they do, Secrets Write can be dropped from the scopes.
- **Approval rights on Supabase's side.** OAuth app approval or listing requirements, and who in the user's organization (Owner, Admin, Developer) may authorize an app or create a project, were not found in the docs.
