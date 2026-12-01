# Which sandbox provider should run a project?

Ticket: [#4](https://github.com/iharsh02/orca/issues/4). Map: [#2](https://github.com/iharsh02/orca/issues/2). Researched 2026-12-01 from official docs, pricing pages and the npm registry.

## Answer

**Use Vercel Sandbox, with one persistent named sandbox per project. Keep E2B as the fallback.**

- **Files between runs:** a Vercel sandbox created with a `name` is persistent by default. When it stops, the filesystem is snapshotted automatically, and any SDK call on the stopped sandbox resumes it. Use the project ID as the name, and set snapshot expiration to `0` so a quiet project is never lost.
- **Lifetime:** the 24-hour cap (Pro) applies to each session, not to the sandbox. Stopping and resuming resets it.
- **Secrets stay out:** credentials brokering adds Orca's Anthropic key and the per-repo GitHub token to outgoing requests at the firewall, so neither enters the sandbox.
- **Cost:** CPU is billed only while it is in use. An agent spends most of a run waiting on the model, so this is the cheapest of the hosted options for this workload. Pro costs $20/month, which is also its included credit. E2B Pro costs $150/month.
- **The rest:** Node 24 and pnpm images, preview URLs from `sandbox.domain(port)`, and a TypeScript SDK (`@vercel/sandbox`).

**Where the agent loop runs:** split it the way Vercel's own `durable-harness` does.

- The `claude` CLI runs **inside** the sandbox. That is the agent loop plus the built-in Bash, Read and Edit tools working on the project files.
- `query()` from the Agent SDK runs **in the worker** and drives that CLI over stdio through the SDK's `spawnClaudeCodeProcess` option.
- Approvals (`canUseTool`), hooks and connector tools (in-process MCP) therefore run in the worker, next to the user's tokens.
- Do not keep the loop in the worker and send each tool call to the sandbox. That means rewriting Claude Code's built-in tools as custom tools.
- End `query()` at every approval and resume the session afterwards, as [#5](https://github.com/iharsh02/orca/issues/5) already concluded.

**Why E2B is the fallback:** E2B is the strongest alternative.

- It pauses with memory and resumes in about 1 second.
- Paused sandboxes are kept indefinitely.
- It injects secrets and supports stdin.
- It loses on base price ($150/month) and on wall-clock CPU billing.

**Rejected:**

- **Daytona:** sandboxes auto-stop after 15 minutes without outside interaction, even with an agent still running. The two lower tiers restrict network access.
- **Fly Machines:** the root filesystem is wiped on restart, volumes live on one host, and there is no first-party TypeScript SDK.
- **Fly Sprites:** a good fit on paper, but its SDK is still 0.2.x.

## Comparison

Cost per hour is for a running sandbox with 2 vCPU and 4 GiB of RAM. Figures marked "calc" are derived from the published rates.

| | Vercel Sandbox | E2B | Daytona | Fly Machines | Fly Sprites |
|---|---|---|---|---|---|
| Isolation | Firecracker microVM | Firecracker microVM | Linux container (VM option) | Firecracker VM | Hardware-isolated VM |
| Agent SDK + Node/pnpm | Yes. `node:24` image ships pnpm, the default image ships coding agents | Yes. Official Claude Code template (`fromNodeImage('24')`) | Yes. Any Docker image | Yes. Any OCI image | Yes. Ubuntu, persistent disk |
| Keeps files between runs | Persistent named sandbox, auto-snapshot on stop, auto-resume. Snapshots expire 30 days after last use by default (configurable to never). Drives also available | Pause keeps disk and memory. Paused sandboxes kept indefinitely. Volumes also available | Stopped sandbox keeps its disk. Auto-archived to object storage after 7 days stopped | Root filesystem wiped on restart. Needs a volume tied to one host | Disk synced to object storage, always persists |
| Cold start / resume | "Start in milliseconds" (no figure) | Resume about 1 s. Pause about 4 s per GiB of RAM | "<90ms" (shown in the docs without explanation) | Create: low double-digit seconds. Start stopped: well under 1 s | Warm 100–500 ms, cold 1–2 s, create 10–30 s |
| Max lifetime | 45 min (Hobby) / 24 h (Pro) per session. Sandbox itself unbounded | 1 h (Hobby) / 24 h (Pro) continuous. Pause resets it | No cap. Auto-stops after 15 min with no outside interaction by default | None documented | None documented. Pauses about 30 s after idle unless held by the Tasks API |
| Network | Allow-all by default. Allow lists. Credentials brokering | Allowed by default. Allow/deny lists. Secret injection | Tiers 1–2 limited to an "essential services" list. Tiers 3–4 open | Open | Open by default. DNS allow list |
| Git push | Git over the network. Brokering can add a GitHub token | Git via `commands.run` (git module deprecated) | GitHub on the essential list | Yes | Yes. Connectors for GitHub |
| Preview URL | `sandbox.domain(port)`, up to 15 ports | `getHost(port)` → `{port}-{id}.e2b.app`, public by default | `{port}-{id}.{proxy}`, token or signed URL | Fly app hostname | `{name}-{org}.sprites.app`, private by default |
| Cost per hour, running | $0.085 RAM + $0.128 per active vCPU-hour → about $0.11 at 10% CPU, $0.34 at 100% (calc) | $0.166 (calc) | $0.166 (calc) | about $0.09 performance-2x, $0.035 shared-cpu-2x with 4 GB (calc) | $0.0385/CPU-h + $0.021875/GB-h |
| Idle / stopped cost | $0 compute. Snapshots $0.08/GB-month | Not stated. Compute is billed "while your sandbox is running" and disk is free | Disk $0.000108/GiB-h after 5 GiB free. Archived: free | $0.15/GB-month root filesystem or volume | Cold storage about $0.02/GB-month |
| Plan base | Pro $20/month (includes $20 credit) | Pro $150/month | Pay as you go | Pay as you go | Pay as you go |
| TypeScript SDK | `@vercel/sandbox` 5.0.0 | `e2b` 2.67.1 | `@daytona/sdk` 2.4.0 | REST Machines API only | `@fly/sprites` 0.2.5 |
| Stdin to a running process (needed for the split loop) | `runCommand({ detached, stdin: true })` + `writeStdin()` | `sendStdin()` | Not checked | n/a | Not checked |

## Findings

### Running the Agent SDK in a sandbox

- `query()` starts a `claude` CLI subprocess and talks to it over stdio. That subprocess owns the shell, the working directory and the JSONL transcripts on local disk. [Hosting the Agent SDK](https://code.claude.com/docs/en/agent-sdk/hosting)
- Requirements: Node.js 18.14+ for the TypeScript SDK. The SDK bundles a native Claude Code binary pinned to the SDK version. Starting size: 1 GiB RAM, 5 GiB disk and 1 CPU per agent. The CLI needs outbound HTTPS to `api.anthropic.com`. [Hosting](https://code.claude.com/docs/en/agent-sdk/hosting)
- Anthropic's hosting page describes a hybrid pattern: ephemeral containers that load a session on start and save it back. It also says token cost "typically dominates container infrastructure cost by an order of magnitude or more" (about $0.05/hour for a minimal container). [Hosting](https://code.claude.com/docs/en/agent-sdk/hosting)
- The TypeScript SDK option `spawnClaudeCodeProcess` is a "Custom function to spawn the Claude Code process. Use to run Claude Code in VMs, containers, or remote environments." The returned object needs only `stdin`, `stdout`, `kill` and exit/error events. [TypeScript reference](https://code.claude.com/docs/en/agent-sdk/typescript)
- Custom tools built with `createSdkMcpServer` run "in-process inside your application, not as a separate process". With a remote CLI, they run in the worker. [Custom tools](https://code.claude.com/docs/en/agent-sdk/custom-tools)
- Vercel's `durable-harness` uses this split in production:
  - In the sandbox: the `claude` CLI, its agent loop, built-in tools and files.
  - In the function: none of Claude Code. The function "only drives it: the Claude Agent SDK sends the CLI its messages and reads what it streams back". It also makes the model calls and runs the app's own tools.
  - Vercel's summary: "The Sandbox holds no secrets."
  - It is marked experimental and pins one SDK version.
  - Source: [Running Claude Code Durably on Vercel](https://vercel.com/docs/agent-harnesses/claude-code)
- E2B publishes a Claude Code template built on Node 24. Its example injects the Anthropic key into requests to `api.anthropic.com` with `Secret.fill`, "so Claude Code only sees a placeholder". [E2B Claude Code template](https://docs.e2b.dev/template/examples/claude-code)

### Vercel Sandbox

- Firecracker microVMs. The default image includes the current Node.js LTS and coding agents. The `vercel/sandbox/node:22|24|26` images include pnpm. Custom OCI images are pulled from Vercel Container Registry. [Overview](https://vercel.com/docs/sandbox), [Images](https://vercel.com/docs/sandbox/concepts/images)
- Persistence:
  - It is the default. "Every sandbox created with `Sandbox.create()` ... is persistent unless you explicitly opt out."
  - Stopping snapshots the filesystem automatically.
  - SDK calls on a stopped sandbox resume it automatically.
  - `Sandbox.getOrCreate({ name, onCreate, onResume })` is the recommended pattern.
  - Source: [Persistence](https://vercel.com/docs/sandbox/concepts/persistent-sandboxes)
- Snapshot expiration defaults to 30 days from last use, and `0` keeps snapshots indefinitely. Sandboxes that can't resume are removed after 14 days of inactivity. [Persistence](https://vercel.com/docs/sandbox/concepts/persistent-sandboxes)
- Limits:
  - Maximum session: 45 minutes (Hobby) and 24 hours (Pro).
  - "The limit resets every time a sandbox stops and resumes, so the total lifetime of a persistent sandbox is effectively unbounded."
  - Default timeout: 5 minutes, extendable.
  - Pro: up to 8 vCPU, 16 GB RAM, 64 GB disk, 15 open ports and 10,000 concurrent sandboxes.
  - Source: [Pricing and quotas](https://vercel.com/docs/sandbox/pricing)
- Pricing (Pro, `iad1`):
  - Active CPU: $0.128/hour. Waiting on I/O and model calls "does not count".
  - Provisioned memory: $0.0212/GB-hour. Each vCPU includes 2 GB.
  - Creations: $0.60 per million.
  - Snapshot storage: $0.08/GB-month.
  - Drives: $0.05/GB-month.
  - Pro usage is charged against a $20/month credit first.
  - Source: [Pricing](https://vercel.com/docs/sandbox/pricing)
- Network:
  - `allow-all` is the default. `deny-all` and allow-list policies are available.
  - Credentials brokering "injects credentials into egressing traffic. The secrets never enter the sandbox". The documented example injects a token for `*.github.com`.
  - Source: [Firewall](https://vercel.com/docs/sandbox/concepts/firewall)
- Preview and process API:
  - `sandbox.domain(port)` "resolves a publicly accessible URL for a port you exposed during creation". Ports must be listed in `ports` (up to 15).
  - `runCommand` accepts `stdin: true` with `detached: true`, so the caller can `writeStdin()`.
  - `source: { type: 'git', url, username, password }` clones a repository when the sandbox is created.
  - Source: [SDK reference](https://vercel.com/docs/sandbox/sdk-reference)

### E2B

- Firecracker microVM per sandbox. [e2b.dev](https://e2b.dev/)
- Persistence:
  - A pause keeps "not only state of the sandbox's filesystem but also the sandbox's memory".
  - Pausing takes about 4 s per GiB of RAM. Resuming takes about 1 s.
  - Paused sandboxes are kept until killed, unless a retention period is set.
  - `onTimeout: 'pause'` plus `autoResume` lets a sandbox wake on the next SDK call or HTTP request.
  - Source: [Persistence](https://docs.e2b.dev/sandbox/persistence), [Sandbox lifetime](https://docs.e2b.dev/faq/sandbox-lifetime)
- The default `onTimeout` is `kill`, which destroys the sandbox's state. Orca must set `pause`. [Sandbox lifetime](https://docs.e2b.dev/faq/sandbox-lifetime)
- Limits:
  - Continuous runtime: 1 hour (Hobby) and 24 hours (Pro). Pausing resets it.
  - Pro allows 100 concurrent sandboxes, rising to 1,100 with add-ons.
  - Sandboxes go up to 8 vCPU and 8 GiB RAM.
  - Source: [Billing & limits](https://docs.e2b.dev/billing), [Pricing](https://e2b.dev/pricing)
- Pricing:
  - $0.000014 per vCPU-second and $0.0000045 per GiB-second. Disk is free.
  - Pro is $150/month. Hobby includes $100 of one-time credit.
  - "You pay per second for compute resources while your sandbox is running."
  - Source: [Pricing](https://e2b.dev/pricing), [Billing](https://docs.e2b.dev/billing)
- Network:
  - Outbound internet is on by default, with allow and deny lists.
  - Public URLs come from `getHost(port)`. They "are reachable by anyone who knows them" unless public access is restricted.
  - Source: [Internet access](https://docs.e2b.dev/network/internet-access), [Public URL](https://docs.e2b.dev/network/public-url)
- `commands.sendStdin()` exists. The `sandbox.git` module is deprecated, so git runs through `commands.run()`. [Commands SDK reference](https://docs.e2b.dev/sdk-reference/js-sdk/v2.67.0/sandbox-commands), [docs index](https://docs.e2b.dev/llms.txt)

### Daytona

- Containers by default. Sandboxes start with 1 vCPU, 1 GB RAM and 3 GiB disk. The per-sandbox maximum is 4 vCPU, 8 GB and 10 GB. [Sandboxes](https://www.daytona.io/docs/en/sandboxes)
- Lifecycle:
  - A stopped container sandbox keeps its filesystem but not its memory.
  - Auto-stop defaults to 15 minutes. Background processes do not reset the timer: a task running more than 15 minutes "without any external interaction ... may auto-stop mid-process".
  - Auto-archive happens after 7 days stopped.
  - Source: [Sandboxes](https://www.daytona.io/docs/en/sandboxes)
- Billing:
  - $0.0504/vCPU-h, $0.0162/GiB-h, and $0.000108/GiB-h of storage after the first 5 GiB.
  - A stopped sandbox is billed for disk only. An archived sandbox is not billed.
  - Source: [Pricing](https://www.daytona.io/pricing), [Billing](https://www.daytona.io/docs/en/billing)
- Tiers:
  - Tier 1 allows 10 vCPU total. Tier 2 needs a $25 top-up and allows 100 vCPU.
  - On Tiers 1–2, network access "is restricted and cannot be overridden", leaving only the essential services list.
  - That list does include Anthropic, GitHub, npm, Vercel, Supabase and Clerk.
  - Source: [Limits](https://www.daytona.io/docs/en/limits), [Network limits](https://www.daytona.io/docs/en/network-limits)
- Preview URLs take the form `https://{port}-{sandboxId}.{daytonaProxyDomain}`. The standard token covers the whole sandbox, and it changes after a stop and start. [Preview](https://www.daytona.io/docs/en/preview)

### Fly Machines and Fly Sprites

- Machines:
  - Creating one "can take some time, maybe low double digit seconds". Starting a stopped one is "well under a second".
  - Management is through a REST API and flyctl.
  - Source: [Machines overview](https://docs.fly.io/machines/overview)
- Storage:
  - "The root file systems of a Fly Machine are ephemeral."
  - Each volume is a slice of NVMe on one server: "It is not network storage."
  - One volume per Machine.
  - Source: [Volumes](https://docs.fly.io/volumes/overview)
- Pricing:
  - shared-cpu-2x with 2 GB: $13.39/month. performance-2x with 4 GB: $66/month. Extra RAM: $6/GB-month.
  - Stopped root filesystem and volumes: $0.15/GB-month.
  - Billed per second while running.
  - Source: [Pricing](https://docs.fly.io/about/pricing)
- Sprites:
  - "Persistent, hardware-isolated Linux VMs on Fly.io for AI agents."
  - A Sprite pauses about 30 s after going idle. Warm wakes take 100–500 ms and cold wakes 1–2 s.
  - Disk persists. Running processes do not survive a cold wake.
  - Each Sprite has a fixed 8 vCPU and 100 GB.
  - Source: [Lifecycle](https://docs.fly.io/sprites/concepts/lifecycle)
- Sprite URL and egress: every Sprite has a private-by-default URL. Outbound access is unrestricted unless a DNS allow list is applied. [Networking](https://docs.fly.io/sprites/concepts/networking)
- Sprite pricing: $0.0385/CPU-hour, $0.021875/GB-hour of memory, and cold storage at about $0.02/GB-month. The JavaScript SDK is `@fly/sprites`. [Sprites](https://fly.io/sprites/)

### SDK packages (npm registry, checked 2026-12-01)

| Package | Version | Published |
|---|---|---|
| [`@vercel/sandbox`](https://www.npmjs.com/package/@vercel/sandbox) | 5.0.0 | 2026-11-25 |
| [`e2b`](https://www.npmjs.com/package/e2b) | 2.67.1 | 2026-11-30 |
| [`@daytona/sdk`](https://www.npmjs.com/package/@daytona/sdk) | 2.4.0 | 2026-11-30 |
| [`@fly/sprites`](https://www.npmjs.com/package/@fly/sprites) | 0.2.5 | 2026-11-19 |
| [`@anthropic-ai/claude-agent-sdk`](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk) | 0.3.333 | 2026-11-30 |

## How this fits Orca

- **Per project:** `Sandbox.getOrCreate({ name: projectId, snapshotExpiration: 0, keepLastSnapshots: { count: 1 }, onCreate, onResume })`. `onCreate` clones the template and installs dependencies. `onResume` restarts the dev server for the preview.
- **Per run:**
  1. The worker starts the CLI in the sandbox through `spawnClaudeCodeProcess` (`runCommand` detached with stdin).
  2. It installs the `claude` binary in the image at the version that matches the worker's SDK.
  3. It passes `cwd` as the project directory.
- **Approvals:** `query()` ends at each approval. The transcript stays on the sandbox's persistent disk under `~/.claude/projects/`, and the next turn resumes with `resume: sessionId`.
- **Secrets:** the firewall policy injects the Anthropic key on `api.anthropic.com`. If key-per-request control is needed, `ANTHROPIC_BASE_URL` points to an Orca proxy instead. The 1-hour per-repo installation token from [#6](https://github.com/iharsh02/orca/issues/6) is added on `github.com`.

## Open questions

- **Spike needed:** drive the remote CLI with `spawnClaudeCodeProcess` over `runCommand` stdin/stdout. Measure how long the stream stays open, and what happens if the worker is checkpointed mid-turn. Not tested here. `durable-harness` shows the pattern works on Vercel's side, but it pins one SDK version.
- **Preview URL stability:** does `sandbox.domain(port)` stay the same across sessions of a persistent sandbox? The SDK reference calls it "this session's route". Not verified.
- **Resume time:** how long does a persistent Vercel sandbox take to resume from its snapshot with a Next.js project and `node_modules`? No number is published.
- **E2B paused cost:** what does a paused E2B sandbox cost? The docs don't say. Disk is listed as free and compute is billed while running, so it is probably nothing. This is an inference.
- **Plans:** both Hobby plans are too short for runs (45 minutes / 1 hour), so a paid plan is needed from the first real user.
- **Not evaluated:** Cloudflare Sandbox SDK (`@cloudflare/sandbox` 1.0.3), Modal Sandboxes (`modal` 0.12.0), and Anthropic Managed Agents with self-hosted sandboxes (an Anthropic-hosted loop that runs tools in our own sandbox). Each could be a later comparison.
- **Version churn:** `@vercel/sandbox` reached 5.0.0 a week before this research and the persistence API is v2+. Expect API churn.
