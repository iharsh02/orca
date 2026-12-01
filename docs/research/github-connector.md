# How should the GitHub connector work?

Research for issue #6 (map: #2). Sources are GitHub's own docs and changelog, read on 2026-12-01.

## Answer

Build one public **GitHub App**, not an OAuth App.

- **Permissions:** request only "Repository creation: write", "Contents: write" and the mandatory "Metadata: read". Add "Workflows: write" only if the agent must edit `.github/workflows`. Do not request "Administration".
- **Connecting:** the user installs the app on their personal account, or on an org, with "Only select repositories" allowed. Turn on "Request user authorization (OAuth) during installation" and expiring user tokens, so one flow gives Orca both an `installation_id` and a user access token. Check the `installation_id` against `GET /user/installations` before saving it.
- **Creating a repo:** use the **user access token** with `POST /user/repos` or `POST /orgs/{org}/repos`. The action is attributed to the user and limited to what the user may do. GitHub adds the new repo to the installation automatically.
- **Pushing from the sandbox:** the Orca API mints an **installation access token** with `repository_ids: [<project repo>]` and `permissions: {contents: write}`. It lasts 1 hour and Orca revokes it when the sandbox stops. Hand it to git as `x-access-token`. The private key, client secret and refresh token never enter the sandbox.
- **Tokens:** user access tokens last 8 hours. Refresh tokens last 6 months and rotate on each use. Installation tokens last 1 hour and are minted on demand, so there is nothing to refresh.
- **Revoking:** react to the `installation` (`deleted`, `suspend`), `installation_repositories` (`removed`) and `github_app_authorization` (`revoked`) webhooks. When the user disconnects in Orca, call `DELETE /applications/{client_id}/grant`, and uninstall with `DELETE /app/installations/{id}` if Orca should uninstall too.

## Findings

### GitHub App vs OAuth App

- GitHub's guidance: "In general, GitHub Apps are preferred over OAuth apps. GitHub Apps use fine-grained permissions, give the user more control over which repositories the app can access, and use short-lived tokens." The one exception is enterprise-level resources, which Orca does not need. [differences](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)
- An OAuth App would need the `repo` scope to create private repos and push. `repo` "grants full access to public and private repositories ... also grants access to manage organization-owned resources including projects, invitations, team memberships and webhooks." [scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps), [create repo](https://docs.github.com/en/rest/repos/repos#create-a-repository-for-the-authenticated-user)
- "Authorizing an OAuth app grants the app access to the user's accessible resources", while "Installing a GitHub App grants the app access to a user or organization account's chosen repositories." [differences](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)
- OAuth App tokens "are long-lived by default". Installation access tokens expire after 1 hour. [differences](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)

### What a user grants: installation vs authorization

- **Install** grants repository and organization permissions on chosen repos. **Authorize** grants account permissions and lets the app act on the user's behalf. "You can install a GitHub App without authorizing the app. Similarly, you can authorize the app without installing the app." [install](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party)
- During install the user picks "All repositories" or "Only select repositories". The docs add: "If the app creates any repositories, the app will automatically be granted access to those repositories as well." [install](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party)
- "Request user authorization (OAuth) during installation" makes the user authorize the app as part of installing it. With it turned on, the Setup URL is replaced by the Callback URL. [register](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
- The `installation_id` query parameter on the setup redirect can be spoofed. GitHub says to "generate a user access token for the user who installed the GitHub App and then check that the installation is associated with that user." [setup URL](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url)
- Store users, repos and orgs by their immutable `id`, never by login or slug. [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)

### Permissions

- The "Repository creation" permission covers `POST /user/repos`, `POST /orgs/{org}/repos`, `POST /repos/{template_owner}/{template_repo}/generate` and forks. It works with both user and installation access tokens. [permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps)
- "If your app only needs 'Administration' permission to create repositories, request the 'Repository creation' permission instead ... Your app is automatically given access to repositories it creates." [choosing permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app)
- The permission was added on 2026-10-13. Before then, creating a repo needed repository administration, which also covers deletion and transfer. "Repository creation" is one of three sensitive permission sets that need org-owner approval. [changelog](https://github.blog/changelog/2026-10-13-github-app-improvements-for-least-privilege-and-management/)
- Git over HTTPS needs "Contents". Files in `.github/workflows` also need "Workflows". [choosing permissions](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app), [permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps)
- When the app adds a permission later, every installation must re-approve it. Until then the old permissions stay in force, and the `installation` webhook sends `new_permissions_accepted` once the user approves. [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)

### Creating the repo (personal account and orgs)

- Personal account: `POST /user/repos`. Org: `POST /orgs/{org}/repos`, where "The authenticated user must be a member of the organization." [repos](https://docs.github.com/en/rest/repos/repos#create-an-organization-repository)
- A user access token "only has permissions that both the user and the app have" and "can only access resources that both the user and app can access." This is why a user-initiated create should use it. [user token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
- GitHub says: "if your GitHub App takes an action on behalf of a user, it should always use a user access token instead of an installation access token. Otherwise, your app might allow a user to see or do things that they shouldn't." [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)
- **Orgs:** anyone can install on their own personal account. Only org owners can install an app that requests sensitive permissions on an org. Members can select the org during install, which sends the owner a request. [install](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party), [changelog](https://github.blog/changelog/2026-10-13-github-app-improvements-for-least-privilege-and-management/)

### Pushing commits from the sandbox

- Mint the token with `POST /app/installations/{id}/access_tokens`, signed with the app JWT. It "will expire after 1 hour". `repositories`/`repository_ids` (up to 500) and `permissions` can narrow it, but never beyond what the installation has. [installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
- For git, use the token as the password: `https://x-access-token:TOKEN@github.com/owner/repo.git`. [installation auth](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
- Installation tokens attribute activity to the app and suit "automations that act independently of users". [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)
- Orca can revoke the token early with `DELETE /installation/token`. [installations API](https://docs.github.com/en/rest/apps/installations#revoke-an-installation-access-token)
- The private key "grants access to every account that the app is installed on" and must never ship to a client. Keep it server-side only, never in a sandbox. [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)
- A user access token should not go into the sandbox either. "Once you use a refresh token, that refresh token and the old user access token will no longer work", so the sandbox and the API refreshing separately would break each other. [refresh](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
- New installation tokens may use a new stateless format (`ghs_APPID_JWT`), so code must not assume a 40-character token. [installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
- GitHub marks bot commits as Verified only when they are made through the API "as the GitHub App" with "no custom author information, custom committer information". Commits made with `git push` are not signed this way. [commit signatures](https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification)

### Token lifetime and refresh

| Token | Lifetime | Renewal | Source |
|---|---|---|---|
| Installation access token (`ghs_`) | 1 hour | Mint a new one with the app JWT | [installation token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app) |
| User access token (`ghu_`) | 8 hours (`expires_in` 28800) | Refresh token | [refresh](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens) |
| Refresh token (`ghr_`) | 6 months (`refresh_token_expires_in` 15897600) | Rotates on each use. When it expires, the user goes through the web flow again | [refresh](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens) |

- Expiring user tokens are on by default for new apps, and "GitHub strongly recommends" leaving them on. [register](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
- Encrypt tokens on the back end, and "consider storing refresh tokens in a separate place from active access tokens." Cache tokens and reuse them until they expire. [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)

### Revoking access

- **User side:** the user revokes authorization under Settings > Applications > Authorized GitHub Apps. Only the person who authorized the app can revoke it. Uninstalling removes repo access. [revoke](https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps)
- **Events Orca receives:** `github_app_authorization` (`revoked`) fires on revocation, and "Revoking the authorization of a GitHub App does not uninstall the GitHub App". `installation` fires with `created`, `deleted`, `suspend`, `unsuspend` and `new_permissions_accepted`, and every app gets it automatically. `installation_repositories` fires with `added` and `removed`. [webhooks](https://docs.github.com/en/webhooks/webhook-events-and-payloads)
- **Orca side:** `DELETE /applications/{client_id}/grant` deletes the grant and every user token. `DELETE /applications/{client_id}/token` revokes one token. [OAuth authorizations API](https://docs.github.com/en/rest/apps/oauth-applications). `DELETE /app/installations/{id}` (JWT) uninstalls, and `PUT /app/installations/{id}/suspended` suspends. [apps API](https://docs.github.com/en/rest/apps/apps)
- The app webhook is disabled automatically on uninstall. OAuth App webhooks are not cleaned up. [differences](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)

### Rate limits

- **Installation tokens:** 5,000 requests per hour per installation. Above 20 repos or 20 org users, the limit grows by 50 per repo or user, up to 12,500. Enterprise Cloud orgs get 15,000. [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- **User tokens:** these count against the user's own 5,000 per hour, shared with their PATs and other apps. [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- **Secondary limits:** no more than 100 concurrent requests, among other limits. Use webhooks instead of polling, and on a 403/429 honour `Retry-After` or `x-ratelimit-reset`. [REST rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api), [best practices](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app)

## Open questions

- **Personal-account create with an installation token:** the permissions table lists `POST /user/repos` as accepting installation tokens. It does not say who "the authenticated user" is in that case, so creating a personal-account repo without a user token is unverified. The recommendation avoids the question by creating with the user token.
- **Repository creation permission is new:** it shipped 2026-10-13. Test it end to end on a personal account and an org before relying on it. The fallback is "Administration: write", which also allows deleting and transferring repos.
- **Workflows permission:** will the agent ever write `.github/workflows`? If yes, add "Workflows: write".
- **Commit author:** commits pushed with git carry whatever author the sandbox sets. Decide whether that is the user (name and noreply email from `GET /user`) or the app's bot identity.
- **Org approval:** an org owner must approve "Repository creation". Decide whether v1 supports orgs or only personal accounts.
- **Clerk sign-in vs GitHub connector:** Clerk's "Sign in with GitHub" is a separate OAuth grant. Whether to link the two, or to use the GitHub App as the Clerk social provider, belongs to the auth ticket.
- **Vercel:** Vercel deploys from the repo through its own GitHub integration. Whether the user must install Vercel's app on the new repo belongs to the Vercel connector ticket. Not checked here.
