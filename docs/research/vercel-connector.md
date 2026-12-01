# How the Vercel connector should work

Research for issue #8. All sources were read on 2026-12-01 from vercel.com/docs and the Vercel REST API reference. In this note, "Vercel project" means the project on the user's Vercel account. "Project" on its own means an Orca Project.

## Answer

**Build the Vercel connector as an unlisted connectable-account Vercel Integration. The user installs it through `https://vercel.com/integrations/<slug>/new`. Orca stores only the installation ID (`icfg_...`) and team ID. For every call, Orca requests a one-hour token with the `client_credentials` grant. There is no refresh token to store.**

- **Integration (recommended).** The user picks one scope at install time: their personal Hobby account or one team. Orca gets the API scopes it declared in the Integration Console, at None, Read or Read/Write. New integrations only issue short-lived tokens. Orca mints each token with its client secret plus the installation ID, so Orca never holds a long-lived user credential. Uninstalling is the revocation: token requests then fail with `invalid_grant`, and Vercel sends an `integration-configuration.removed` webhook. Unlisted ("Community") integrations can be installed from Orca's own site. A marketplace listing needs 500 installs.
- **Sign in with Vercel (not now).** This is OIDC with a one-hour access token and a 30-day rotating refresh token. Its fine-grained API permissions (Projects, Deployments, Production/Non-Production Environment Variables) are a better fit on paper, but Vercel marks them **"currently in private beta"**. Without them, the token only identifies the user. Revisit once they reach general availability.
- **Pasted access tokens (rejected).** The user chooses the scope (Full Account, Team or Project) and the expiry. The only scopes are those three, with no per-permission limits, so a Team token is full read/write on the whole team. Orca cannot refresh the token, and a Project-scoped token cannot exist before Orca has created the Vercel project. This is the worst option for both security and UX.
- **Deploy flow:** create the Vercel project with `POST /v11/projects` and `gitRepository: {type: "github", repo: "owner/name"}`. Set env vars with `POST /v10/projects/{id}/env?upsert=true`. After that, every push to the user's GitHub repo deploys automatically. Orca can also trigger a deploy with `POST /v13/deployments` and `gitSource`. To read status and build logs, use `GET /v13/deployments/{id}` and `GET /v3/deployments/{id}/events` (`follow=1` streams them), plus the `deployment.succeeded` and `deployment.error` webhooks.
- **Hobby constraints that affect Orca's design:**
  - Hobby is "personal or non-commercial use" only.
  - A Hobby account **cannot connect a Vercel project to a GitHub repo owned by a GitHub organization**.
  - Hobby gets 1 concurrent build and 100 deployments per day.
  - The Vercel GitHub App must be able to see the repo, and the installing user must own the personal repo.

## Findings

### 1. The three ways to get access

| | Vercel Integration (connectable account) | Sign in with Vercel | Pasted access token |
| --- | --- | --- | --- |
| What the user grants | One scope (personal account or one team). Project access: the user selects projects at install. The API scopes the integration declared, each None/Read/Read-Write | Identity claims, plus API permissions per team/project (private beta) | Full Account, one Team, or one Project. Full read/write within that scope |
| Token lifetime | 1 hour. Minted on demand via `client_credentials`. No refresh token | Access 1 hour. Refresh 30 days, rotating, single use | User-chosen expiry |
| Revocation | User uninstalls. Webhook `integration-configuration.removed` | Revoke endpoint, or "invalidate all tokens" in the dashboard | User deletes the token |
| Ready today | Yes | Identity: yes. API permissions: private beta | Yes |

#### Integrations

- Vercel offers two integration types: "Native integrations" (billed through Vercel) and "Connectable accounts", which "allow you to connect Vercel with an existing account on a third-party platform". ([Integrations](https://vercel.com/docs/integrations))
- Once created, a connectable account integration "will be assigned the **Community** badge and be available for external users to download. You can share it with users either through your site or through the Vercel deploy button". A public marketplace listing requires "at least 500 active installations". ([Create an Integration](https://vercel.com/docs/integrations/create-integration#connectable-account-integrations))
- To start the install from your own app, use `https://vercel.com/integrations/:slug/new`. The redirect URL then receives `code`, `teamId` ("only if a team is selected"), `configurationId`, `next`, `state` and `source=external`. ([Requirements for listing an Integration, External installation flow](https://vercel.com/docs/integrations/create-integration/submit-integration#external-installation-flow))
- During install, the user selects "which projects the integration will have access to". ([Add a Connectable Account](https://vercel.com/docs/integrations/install-an-integration/add-a-connectable-account)) The user can change project access later under **Manage Access**. ([Permissions and Access](https://vercel.com/docs/integrations/install-an-integration/manage-integrations-reference#manage-project-access)) The removal webhook carries `projectSelection` (`all` or `selected`). ([Webhooks API](https://vercel.com/docs/webhooks/webhooks-api))
- The integration scopes that matter for Orca are `project`, `deployment`, `project-env-vars` ("integration-owned project environment variables"), `global-project-env-vars` ("all account project environment variables"), `integration-configuration`, `team` and `user`. Scope additions require every affected user to confirm. Removals apply immediately. ([Building Integrations with Vercel REST API, Scopes](https://vercel.com/docs/integrations/create-integration/vercel-api-integrations#scopes))
- Read access under the Deployment permission "Includes build logs". The Project write permission "Creates, updates, and deletes projects for the hobby or team account". ([Permissions and Access](https://vercel.com/docs/integrations/install-an-integration/manage-integrations-reference#permission-types))
- Exchange the code "**once**, within **30 minutes**" at `POST https://api.vercel.com/v2/oauth/access_token`. The response includes `installation_id`, `user_id` and `team_id`. "If `team_id` is not null … append the `teamId` query parameter to each API request." ([Building Integrations with Vercel REST API](https://vercel.com/docs/integrations/create-integration/vercel-api-integrations#exchange-code-for-access-token))
- "Long-lived access tokens are deprecated. Don't build new integrations that store or reuse the access token from the code exchange." ([same page](https://vercel.com/docs/integrations/create-integration/vercel-api-integrations#use-short-lived-access-tokens))
- "New integrations always issue short-lived access tokens … You can't turn this off." To get a token, `POST https://api.vercel.com/v2/oauth/access_token` with HTTP Basic client ID/secret, `grant_type=client_credentials` and `installation_id=icfg_...`. The response has `expires_in: 3600`. "Vercel doesn't issue refresh tokens, so when you need a new token, send the same request again." `invalid_grant` means the installation "doesn't exist … or is disabled or removed", so "treat it as uninstalled". Token requests themselves can return `429 rate_limit_exceeded`, so cache one token per installation. ([Migrating to Short-Lived Access Tokens](https://vercel.com/docs/integrations/create-integration/short-lived-access-tokens))
- A team installation's token "is associated with the developer who originally installed it. If the developer loses access to the team, the integration will become disabled". A disabled integration is removed after 30 days, and "Any environment variables that were created by that integration will also be removed - this may prevent new deployments from working." ([Permissions and Access, Disabled integrations](https://vercel.com/docs/integrations/install-an-integration/manage-integrations-reference#disabled-integrations))
- Integration webhooks include `deployment.created`, `deployment.succeeded`, `deployment.error`, `deployment.canceled`, `project.created`, `project.removed` and `integration-configuration.removed`. ([Requirements for listing an Integration, Webhook URL](https://vercel.com/docs/integrations/create-integration/submit-integration#webhook-url)) They are signed with `x-vercel-signature`, an HMAC-SHA1 of the body keyed with the integration's client secret. Failed deliveries are retried for up to 24 hours. ([Webhooks API, Securing webhooks](https://vercel.com/docs/webhooks/webhooks-api#securing-webhooks))

#### Sign in with Vercel

- It uses OAuth 2.0 plus OIDC, with PKCE required (`code_challenge_method` must be `S256`). The scopes are `openid`, `profile`, `email` and `offline_access`. ([Authorization Server API](https://vercel.com/docs/sign-in-with-vercel/authorization-server-api))
- "Access Tokens are valid for one hour … Refresh Tokens are valid for 30 days. When you exchange a Refresh Token for an Access Token, you also receive a new Refresh Token." ([Tokens](https://vercel.com/docs/sign-in-with-vercel/tokens))
- "Permissions for issuing API requests and interacting with team resources are currently in private beta." The permissions list includes Projects, Deployments, Production Environment Variables and Non-Production Environment Variables, each granted per team or per project. ([Scopes and Permissions](https://vercel.com/docs/sign-in-with-vercel/scopes-and-permissions#permissions))
- The revoke endpoint is `https://api.vercel.com/login/oauth/token/revoke`. "If the Access Token is revoked, the Refresh Token is also revoked." ([Authorization Server API, Revoke](https://vercel.com/docs/sign-in-with-vercel/authorization-server-api#revoke-token-endpoint))

#### Pasted access tokens

- The three scope levels are Full Account ("Acts on your personal account and every team you belong to"), Team and Project. The user chooses an expiration at creation. ([Access tokens](https://vercel.com/docs/accounts/access-tokens#token-scoping-levels))
- "Team- and project-scoped tokens do not require the `teamId` query parameter … Full-account tokens still need `?teamId=`." ([Access tokens](https://vercel.com/docs/accounts/access-tokens#use-a-scoped-token-with-the-api))

#### Not applicable: Vercel Connect

[Vercel Connect](https://vercel.com/docs/connect) runs in the opposite direction. It gives apps deployed on Vercel tokens for third-party services. It does not give a third party access to a user's Vercel account.

### 2. Creating a Vercel project linked to the user's GitHub repo

- `POST https://api.vercel.com/v11/projects` takes `name`, `framework` (for example `nextjs`), `gitRepository: {type: "github", repo: "owner/name"}` and `environmentVariables[]`. "Pushes to the connected repo trigger automatic deployments." ([Create a new project](https://vercel.com/docs/rest-api/projects/create-a-new-project))
- "Vercel connects to GitHub through the Vercel GitHub App, and the app only sees the repositories you grant it access to." If the app was installed with "Only select repositories", it cannot see repositories created later. For a personal repo, "you must be the repository **Owner**". For an org repo, you must be an Owner, or a Member with write access. ([Deploying GitHub Projects with Vercel, Missing Git repository](https://vercel.com/docs/git/vercel-for-github#missing-git-repository))
- "Vercel does not support connecting a project on your Hobby team to Git repositories owned by Git organizations." ([Limits, Connecting a project to a Git repository](https://vercel.com/docs/limits#connecting-a-project-to-a-git-repository))
- Vercel "will **deploy every push by default**", including pull requests, which get preview URLs. ([Deploying GitHub Projects with Vercel](https://vercel.com/docs/git/vercel-for-github#a-deployment-for-each-push))

### 3. Environment variables

- `POST /v10/projects/{idOrName}/env` takes `key`, `value`, `type` (`encrypted`, `plain`, `sensitive`, `system`), `target` (`production`, `preview`, `development`) and an optional `gitBranch`. "If you include `upsert=true` … the existing variable's value will be updated." ([Create one or more environment variables](https://vercel.com/docs/rest-api/projects/create-one-or-more-environment-variables))
- Integration scope `project-env-vars` covers only variables the integration created. `global-project-env-vars` covers all of them. Variables an integration creates display its logo. ([Building Integrations with Vercel REST API](https://vercel.com/docs/integrations/create-integration/vercel-api-integrations#modifying-environment-variables-on-a-project))
- Each environment of a project can have at most 1000 variables, with 64KB in total for Node.js. ([Limits, Environment variables](https://vercel.com/docs/limits#environment-variables))

### 4. Triggering and reading deployments and build logs

- `POST /v13/deployments` with `gitSource` (`type: "github"`, plus `repoId` or `org`/`repo`, plus `ref`/`sha`), `project` and `target`. The deployment goes through `QUEUED` → `INITIALIZING` → `BUILDING` → `READY` or `ERROR`. ([Create a new deployment](https://vercel.com/docs/rest-api/deployments/create-a-new-deployment))
- `GET /v3/deployments/{idOrUrl}/events` returns "the build logs of a deployment … as an infinite stream of logs or as a JSON endpoint". `follow=1` streams live events, and `limit=-1` returns all of them. Event types include `stdout`, `stderr`, `command`, `exit` and `deployment-state`. ([Get deployment events](https://vercel.com/docs/rest-api/deployments/get-deployment-events))
- "Build logs are stored indefinitely for each deployment." Runtime logs are kept for 1 hour on Hobby and 1 day on Pro. ([Limits, Logs](https://vercel.com/docs/limits#logs))

### 5. Rate limits and Hobby restrictions

- Hobby vs Pro: 200 vs unlimited projects. 100 vs 6000 deployments per day. 1 vs up to 500 concurrent deployments. 25 vs 150 Vercel projects per Git repository. A deployment can build for at most 45 minutes. ([Limits, General limits](https://vercel.com/docs/limits#general-limits))
- API rate limits:
  - Deployments: 100 per hour on Free and 450 on Pro. 60 per five minutes on Free.
  - Deployments retrieval: 500 per minute.
  - Env var creation and updates: 120 per minute each. Retrieval: 500 per minute.
  - Most limits apply to the owner (team or user), so all of Orca's calls for one user share the same budget. ([Limits, Rate limits](https://vercel.com/docs/limits#rate-limits))
- A rate-limited request returns `rate_limited` with `limit.remaining`, `reset` and `resetMs`. "The limit of requests is per endpoint basis." ([REST API Errors](https://vercel.com/docs/rest-api/errors#rate-limited))
- Terms of Service, section 4: "You shall only use the Services under a Hobby plan for your personal or non-commercial use." ([Terms of Service](https://vercel.com/legal/terms)) "Hobby plans will be paused when they exceed the included free tier usage." ([Account Plans](https://vercel.com/docs/plans#what-happens-when-i-reach-100%-usage))
- Vercel's custom domain error for Hobby accounts reads `custom_domain_needs_upgrade`: "To add a custom domain to your account or team you need to upgrade to a paid plan." ([REST API Errors](https://vercel.com/docs/rest-api/errors#custom-domain-needs-a-plan-upgrade))

## Suggested connector shape

1. **Connect:** redirect the user to `https://vercel.com/integrations/<slug>/new?state=...`. On the callback, check `state` and exchange the `code` once, keeping only `installation_id`, `team_id` and `user_id`. Ask the user to grant **All Projects**, because Orca creates new Vercel projects (see open question 1).
2. **Scopes:** `project` Read/Write, `deployment` Read/Write, `project-env-vars` Read/Write, `integration-configuration` Read/Write, `user` Read, `team` Read.
3. **Each call:** get a cached `client_credentials` token for the installation, or request a new one, and add `teamId` when `team_id` is set.
4. **Webhooks:** `integration-configuration.removed` marks the connector disconnected. `deployment.*` events update the run's deploy status.
5. **Disconnect from Orca:** `DELETE /v1/integrations/configuration/{id}`, which the `integration-configuration` Read/Write scope allows.

## Open questions

1. **Selected-projects installs:** can a connectable-account integration installed with "Specific Projects" create a new Vercel project, and can it then access that project? The docs do not say. This needs a test install.
2. **Git linking via an integration token:** does `gitRepository` linking need the installing Vercel user to have a GitHub login connected, and the Vercel GitHub App installed on the repo owner? The create-project reference does not list prerequisites. The dashboard docs imply the GitHub App is required. This needs a test.
3. **Uninstall cleanup:** does uninstalling remove the env vars the integration created? The docs say this only for disabled integrations that are auto-removed after 30 days. If it also happens on uninstall, the user's deployed app could lose its Supabase or Clerk keys. Using `global-project-env-vars` instead may avoid this, but that is unverified.
4. **Approval for unlisted integrations:** the create flow says "Once your integration is approved", but the connectable-accounts section says it is available as soon as it gets the Community badge. Whether Vercel reviews an unlisted integration before it can be installed is unclear.
5. **Runtime log scope:** which integration scope covers runtime logs (`GET /v1/projects/{projectId}/deployments/{deploymentId}/runtime-logs`) is not stated.
6. **Sign in with Vercel timing:** when its API permissions leave private beta. If they do, it may replace the integration, because users would grant per-project permissions.
