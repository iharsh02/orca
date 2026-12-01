# sprat

A terminal agent that adds auth, payments and a database to your own Next.js app. You chat with it; it reads the project, shows a plan, waits for your approval, installs packages, edits code and runs your typecheck, lint and build.

## Run it

sprat uses your own Claude Code login. Install Claude Code, run `claude auth login`, and leave `ANTHROPIC_API_KEY` unset unless you want to pay by API key.

```sh
pnpm --filter sprat build
cd ~/your-next-app && node ~/path/to/orca/apps/cli/dist/index.js
```

Providers are optional and use your existing sign-ins:

- Supabase: install the Supabase plugin in Claude Code.
- Clerk: `claude mcp add --transport http clerk https://mcp.clerk.com/mcp`, sign in with `/mcp`, and optionally `npx skills add clerk/skills`.

The header shows which providers connected.

## How it is built

| Path | Job |
| --- | --- |
| `src/utils/agent.ts` | The only place that calls the Agent SDK: prompt, tools, limits, hook |
| `src/utils/guard.ts` | `PreToolUse` hook; its deny wins over everything |
| `src/tools/` | sprat's own tools: `submitPlan`, `installPackages`, `runShadcn`, `runVerify` |
| `src/utils/providers.ts` | Supported providers, how to find them, and the tools each may use |
| `src/utils/skills.ts` | Wraps installed provider skills into one local plugin |
| `src/components/` | Ink terminal UI |

sprat starts the engine isolated: no user settings, hooks, CLAUDE.md or claude.ai connectors. It loads only the providers and skills listed in `src/utils/providers.ts`, and only their read-only tools.

## Safety rules

- Edits need an approved plan and only touch files in it.
- Nothing reads or writes `.env*` (except `.env.example`); a project-wide Grep skips them.
- No reads or edits outside the project, except loaded plugin and skill folders.
- No shell. Installs only packages in the approved plan, without a shell.
- Provider tools not on the allowlist are blocked. The only account changes allowed are restoring or creating a Supabase project and applying a migration: each must be in the approved plan, and you approve the exact change before it runs.
- sprat writes public `NEXT_PUBLIC_*` values (Supabase URL, publishable key) to `.env.local` with `writeEnv`; secret keys stay in your todo.

## Develop

```sh
pnpm --filter sprat dev     # run from source in the current folder
pnpm --filter sprat test    # guard and tool tests, no model calls
pnpm lint:fix
```

New tools go in `src/tools/`, their input schema in `src/utils/schema.ts`, and a test in `test/`.
