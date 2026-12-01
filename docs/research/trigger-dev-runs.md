# Can Trigger.dev run long agent runs with approvals and live progress?

Ticket: [#5](https://github.com/iharsh02/orca/issues/5). Researched 2026-12-01 against Trigger.dev v4 docs and the Claude Agent SDK hosting docs.

## Answer

Yes, with one caveat that needs a spike.

- **Duration:** no maximum run duration. `maxDuration` is an opt-in cap on CPU time, and waiting does not count toward it.
- **Approvals:** waitpoint tokens (`wait.createToken` / `wait.forToken`) pause a run for minutes, hours or weeks. The run is checkpointed, so it uses no compute and releases its concurrency slot. The browser can complete a token directly with a scoped token.
- **Live progress:** Realtime covers this. `useRealtimeRun` shows status and metadata, and `useRealtimeStream` streams agent output.
- **Cancel:** `runs.cancel(runId)` from the API, plus an `AbortSignal` and an `onCancel` hook in the task.
- **Price:** you pay only for compute while executing. For example, `medium-1x` (1 vCPU, 2 GB) costs $0.000085/s, about $0.31 per active hour. Each run costs $0.000025. Waiting is free.
- **Repo fit:** a `packages/tasks` (or `apps/worker`) package with its own `trigger.config.ts`. Hono triggers tasks with `tasks.trigger<typeof task>()` and a type-only import.

**Caveat:** suspend and resume is a CRIU process checkpoint. The Claude Agent SDK runs the agent as a separate `claude` CLI subprocess that keeps its transcript on local disk. Trigger.dev does not document whether a child process, its open sockets and the local filesystem survive a checkpoint. So "call `wait.forToken` inside `canUseTool` and let the whole agent freeze" is unverified. The safe design ends the agent's `query()` at each approval, waits on the token, then resumes the session from a `SessionStore`. Spike both approaches before committing.

## Findings

### Run duration

- "Runs have no maximum duration. You set a default maxDuration for your project and can override it per task or per run, or set it to timeout.None to let a run execute indefinitely." ([limits](https://trigger.dev/docs/limits#run-duration))
- `maxDuration` "is compared to the CPU time elapsed since the start of a single execution". Time in `wait.for`, `triggerAndWait` and `batchTriggerAndWait` is excluded. The minimum is 5 seconds, and a default must be set in `trigger.config.ts`. ([max-duration](https://trigger.dev/docs/runs/max-duration))
- On Cloud, a run can sit **queued** for at most 14 days (TTL). This limits waiting for a concurrency slot, not execution. ([limits](https://trigger.dev/docs/limits#maximum-run-ttl))
- If a run exceeds `maxDuration`, `cleanup`, `onSuccess` and `onFailure` are not called. ([max-duration](https://trigger.dev/docs/runs/max-duration#maxduration-and-lifecycle-functions))

### Pausing for approval without paying for idle compute

- Waitpoint tokens "pause task runs until you complete the token" and are meant for "approval workflows ... human-in-the-loop processes". ([wait-for-token](https://trigger.dev/docs/wait-for-token))
- `wait.createToken({ timeout?, idempotencyKey?, idempotencyKeyTTL?, tags? })` returns `{ id, url, isCached, publicAccessToken }`. The timeout is optional (the example uses `"4w"`), and the docs state no maximum. `wait.forToken<T>(token)` returns `{ ok, output, error }`. The only possible error is a timeout. ([wait-for-token](https://trigger.dev/docs/wait-for-token))
- There are three ways to complete a token:
  - From the backend, call `wait.completeToken(id, output)`.
  - Server to server, POST to `token.url`.
  - From the browser, POST to `https://api.trigger.dev/api/v1/waitpoints/tokens/{id}/complete` with the token's `publicAccessToken`. That endpoint has CORS enabled. `token.url` does not. ([wait-for-token](https://trigger.dev/docs/wait-for-token))
- Input streams are an alternative. `inputStream.wait()` "suspends the task entirely, freeing compute resources" and uses waitpoint tokens internally, with typed payloads. `.once()` and `.on()` keep the process alive and are billed. Input streams need SDK 4.4.2 or later. ([streams](https://trigger.dev/docs/tasks/streams))
- Cost while waiting:
  - "A waiting run doesn't use compute." ([introduction](https://trigger.dev/docs/introduction))
  - "You are only charged when your tasks are executing." ([pricing](https://trigger.dev/pricing))
- Concurrency while waiting:
  - "Concurrency is only released when a run reaches a waitpoint and is checkpointed." ([queue-concurrency](https://trigger.dev/docs/queue-concurrency))
  - `wait.for`/`wait.until` checkpoint only after 60 s, although compute stops being billed after 5 s. Some older doc pages still say waits over 5 s checkpoint. That wording was corrected in [triggerdotdev/trigger.dev#4405](https://github.com/triggerdotdev/trigger.dev/pull/4405) (merged 2026-07-28).
- How the checkpoint works: "CRIU ... to create a checkpoint of the task's entire state, including memory, CPU registers, and open file descriptors", which is restored "into a new execution environment". ([how-it-works](https://trigger.dev/docs/how-it-works))
  - A new microVM runtime takes a "full Firecracker VM snapshot: every byte of memory plus filesystem state". It is private beta and staging only. ([ai-chat/how-it-works](https://trigger.dev/docs/ai-chat/how-it-works), [compute-private-beta](https://trigger.dev/docs/compute-private-beta))
- After resume, remote peers will have closed idle sockets. The docs say DB pools reconnect on first use, and a pg pool needs an `error` handler or the worker can crash right after resuming. ([database-connections](https://trigger.dev/docs/database-connections#how-suspend-affects-connections))

### Claude Agent SDK inside a Trigger.dev task

- Trigger.dev has an official guide for the Agent SDK:
  - Put `@anthropic-ai/claude-agent-sdk` in `build.external`.
  - Set `ANTHROPIC_API_KEY` as an env var.
  - The example uses `machine: "small-2x"` and a `mkdtemp` working directory.
  - The guide does not cover approvals inside the loop or checkpointing. ([claude-code-trigger](https://trigger.dev/docs/guides/ai-agents/claude-code-trigger))
- "When your code calls `query()`, the SDK spawns a separate `claude` CLI process and talks to it over stdio. That subprocess owns the shell, the working directory, and the JSONL session transcripts on local disk." ([Agent SDK hosting](https://code.claude.com/docs/en/agent-sdk/hosting))
- The Agent SDK docs describe a "hybrid sessions" pattern: ephemeral containers that resume a session by ID from a `SessionStore` (`query({ prompt, options: { resume: sessionId, sessionStore } })`). They say "the store is required for this pattern". This maps to: run the agent until it needs approval, end the query, `wait.forToken`, then resume the session. ([Agent SDK hosting](https://code.claude.com/docs/en/agent-sdk/hosting#hybrid-sessions))
- Suggested sizing is "1 GiB RAM, 5 GiB disk, and 1 CPU per agent" as a floor. That is `small-2x` or `medium-1x` on Trigger.dev. Every preset has 10 GB disk. ([Agent SDK hosting](https://code.claude.com/docs/en/agent-sdk/hosting#resources), [machines](https://trigger.dev/docs/machines))

### Streaming progress to the browser

- Realtime has two channels:
  - Run updates (status, metadata, tags) via `useRealtimeRun`.
  - Streams (data you define) via `useRealtimeStream`.
  - They can be used together. ([realtime overview](https://trigger.dev/docs/realtime/overview))
- Progress pattern: `metadata.set()` in the task, then `useRealtimeRun` re-renders the component on each change. ([react-hooks/subscribe](https://trigger.dev/docs/realtime/react-hooks/subscribe))
- Streams:
  - Defined with `streams.define<T>({ id })` and written with `.append()`, `.pipe()` or `.writer()`.
  - Read in the backend with `.read()`, or in React with `useRealtimeStream`.
  - Need SDK 4.1.0 or later.
  - Limits: unlimited streams per run, 300 MiB per stream, 28-day retention. ([streams](https://trigger.dev/docs/tasks/streams))
- Gotcha for approval waits: a stream that stays empty for about 1 hour may be garbage-collected (`S2Error: Stream is being deleted`), and the task then retries from the start. Close the stream before a long wait and reopen it on resume, or write a heartbeat every 20–30 minutes. ([streams](https://trigger.dev/docs/tasks/streams))
- Browser auth:
  - `auth.createPublicToken({ scopes: { read: { runs: [runId] } }, expirationTime })` defaults to 15 minutes and can be set up to 30 days.
  - `handle.publicAccessToken` from `trigger()` expires after 1 hour.
  - So Hono must mint fresh tokens for runs that outlive these expiries. ([realtime auth](https://trigger.dev/docs/realtime/auth))
- Concurrent Realtime connections: Free 10, Hobby 150, Pro 1,000+ (then $10/month per 1,000). ([limits](https://trigger.dev/docs/limits), [pricing](https://trigger.dev/pricing))

### Cancelling a run

- From the backend, call `runs.cancel("run_...")`. This has no effect on a completed run. ([runs/cancel](https://trigger.dev/docs/management/runs/cancel))
- In the task, `run()` receives a `signal` that aborts on cancel, and an `onCancel` hook gets up to 30 s before the process is killed. ([tasks/overview](https://trigger.dev/docs/tasks/overview#oncancel-function))
- "`onCancel` only runs if the run is actively executing." A run cancelled while suspended, for example waiting for approval, gets no `onCancel`. So sandbox and credit cleanup must happen in the Orca API when it cancels, not in the task. ([tasks/overview](https://trigger.dev/docs/tasks/overview#oncancel-function))
- `onFailure` does not fire for Canceled, Crashed or System failure. ([tasks/overview](https://trigger.dev/docs/tasks/overview))

### Pricing for this pattern

| Machine | vCPU / RAM | $/sec | ≈ $/active hour |
|---|---|---|---|
| small-2x | 1 / 1 GB | 0.0000675 | 0.24 |
| medium-1x | 1 / 2 GB | 0.0000850 | 0.31 |
| medium-2x | 2 / 4 GB | 0.0001700 | 0.61 |

Source: [pricing](https://trigger.dev/pricing).

- Each run invocation costs $0.000025, and DEV environment runs are free.
- Plans:

  | Plan | Price | Usage included | Production concurrency |
  |---|---|---|---|
  | Free | $0 | $5 | 20 |
  | Hobby | $10/month | $10 | 50 |
  | Pro | $50/month | $50 | 200+ |

  ([pricing](https://trigger.dev/pricing), [limits](https://trigger.dev/docs/limits))
- A 20-minute active agent run on `medium-1x` costs about $0.10 in Trigger.dev compute. Approval waits are free.
- Anthropic tokens will dominate: "Anthropic token cost typically dominates container infrastructure cost by an order of magnitude or more." ([Agent SDK hosting](https://code.claude.com/docs/en/agent-sdk/hosting#cost))
- Log retention: Free 1 day, Hobby 7 days, Pro 30 days. ([limits](https://trigger.dev/docs/limits))

### Fit with a pnpm Turborepo and Hono

- Trigger.dev documents two Turborepo layouts:
  - A `packages/tasks` package (`@repo/tasks`) with its own `trigger.config.ts`.
  - Trigger.dev installed in an app.
- Apps import `tasks` plus a **type-only** import of the task and call `tasks.trigger<typeof myTask>("id", payload)`.
- Dev runs with `npx trigger.dev@latest dev` or `turbo run dev:trigger --filter=...`.
- SDK, build package and CLI are all `^4`, and versions must match. ([manual-setup#monorepo-setup](https://trigger.dev/docs/manual-setup#monorepo-setup))
- The backend uses a "Trigger only" `TRIGGER_SECRET_KEY`. Importing a task instance into backend code "is not recommended, as it can pull in a lot of unnecessary code". ([triggering](https://trigger.dev/docs/triggering#triggering-from-your-backend))
- Hono is not special-cased. It is plain Node using `@trigger.dev/sdk`. The docs mention Hono only as a place to expose token-mint endpoints. ([ai-chat/migrating-from-a-route-handler](https://trigger.dev/docs/ai-chat/migrating-from-a-route-handler))
- Tasks are deployed to Trigger.dev's own infrastructure with `trigger deploy`, or by the GitHub integration (which supports ignored paths for monorepos). `apps/worker` would become the tasks package rather than a self-run Node process. ([github-integration](https://trigger.dev/docs/github-integration))
- This repo uses turbo `^2.11.13` and pnpm 11 per the root `package.json`. The docs' example uses turbo `^2.4.4` and pnpm 9. No conflict found, but pnpm 11 is not tested in the docs.

### Alternatives, briefly

- **Inngest:**
  - Runs last up to 30 days on Free and 90 days on Pro, including `waitForEvent` and sleep time.
  - Each step is capped at 2 hours "subject to the function host's shorter timeout".
  - There are 1,000 steps per function and 32 MiB of state. ([Inngest limits](https://www.inngest.com/docs/usage-limits/inngest))
  - Steps execute on our own host, so the long-lived Agent SDK subprocess still needs a host. Inngest only adds the durable waits around it.
- **BullMQ:**
  - Self-hosted on Redis.
  - Jobs hold a lock that the worker must keep renewing. A stalled job goes back to waiting or fails. ([BullMQ stalled jobs](https://docs.bullmq.io/guide/workers/stalled-jobs))
  - We found no built-in suspend-on-external-input. Approvals, idle cost, progress streaming and hosting would all be ours to build.
- **Anthropic Managed Agents:** Anthropic hosts the agent loop and a sandbox, with streamed events. This may remove the need for a job runner for the agent loop itself. ([Agent SDK hosting](https://code.claude.com/docs/en/agent-sdk/hosting), [Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview))
- **Trigger.dev `chat.agent`:** this is Trigger.dev's own agent framework. It has built-in tool approvals (`needsApproval`), streaming, suspend between turns and crash recovery, but it is built on the Vercel AI SDK, not the Claude Agent SDK. ([ai-chat/backend](https://trigger.dev/docs/ai-chat/backend), [human-in-the-loop](https://trigger.dev/docs/ai-chat/patterns/human-in-the-loop))

## Open questions

1. Does a CRIU checkpoint on Trigger.dev Cloud capture the Agent SDK's `claude` child process and its local files? This decides between "freeze mid-`canUseTool`" and "end `query()` and resume from a `SessionStore`". Spike it with a deployed task that calls `wait.forToken` inside `canUseTool` and waits more than 60 s.
2. Is `wait.forToken` excluded from `maxDuration` CPU time? The page names `wait.for` and `triggerAndWait` only. It probably is, since the run is checkpointed, but this is unverified.
3. Where does the agent loop run relative to the per-project cloud sandbox? Option A: in the Trigger.dev task, with tools reaching into the sandbox remotely. Option B: inside the sandbox, with Trigger.dev only orchestrating. With option B, an approval wait idles the sandbox, not Trigger.dev, and the sandbox's own idle pricing applies. This overlaps with the sandbox ticket.
4. What happens to an approval token when the user cancels? Cancelling a suspended run skips `onCancel`. Does the waitpoint need explicit cleanup?
5. Pro's 1,000 Realtime connections and 200 concurrent runs set the ceiling for simultaneous watchers and active runs. Is that enough for launch, or are add-ons needed?
