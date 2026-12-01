import assert from "node:assert/strict";
import { test } from "node:test";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { Plan } from "../src/utils/schema.js";
import { setupTracker } from "../src/utils/setup.js";

const plan: Plan = {
  summary: "Notes",
  files: [],
  packages: [],
  components: [],
  actions: [],
  env: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"],
  todo: [],
};

const hookInput = (fields: Record<string, unknown>) =>
  ({
    session_id: "s",
    transcript_path: "",
    cwd: "/project",
    ...fields,
  }) as Parameters<HookCallback>[0];

const signal = { signal: new AbortController().signal };

const used = async (
  setup: ReturnType<typeof setupTracker>,
  tool_name: string,
  tool_input: Record<string, unknown>,
) =>
  setup.observe(
    hookInput({
      hook_event_name: "PostToolUse",
      tool_name,
      tool_input,
      tool_response: {},
      tool_use_id: "t",
    }),
    "t",
    signal,
  );

const stop = (setup: ReturnType<typeof setupTracker>, again = false) =>
  setup.beforeStop(
    hookInput({ hook_event_name: "Stop", stop_hook_active: again }),
    undefined,
    signal,
  );

test("sends sprat back when a migration is written but not applied", async () => {
  const setup = setupTracker(() => plan);
  await used(setup, "Write", {
    file_path: "/project/supabase/migrations/20261127000000_create_notes.sql",
  });
  const blocked = await stop(setup);
  assert.equal("decision" in blocked && blocked.decision, "block");
  assert.match(("reason" in blocked && blocked.reason) || "", /create_notes/);
  assert.match(("reason" in blocked && blocked.reason) || "", /writeEnv/);
  assert.deepEqual(await stop(setup, true), {});
});

test("lets sprat finish once the setup is done or the developer declined", async () => {
  const done = setupTracker(() => plan);
  await used(done, "Write", {
    file_path: "/project/supabase/migrations/20261127000000_create_notes.sql",
  });
  await used(done, "mcp__plugin_supabase_supabase__apply_migration", {
    name: "create_notes",
  });
  await used(done, "mcp__sprat__writeEnv", {});
  assert.deepEqual(await stop(done), {});

  const declined = setupTracker(() => plan);
  await used(declined, "Write", {
    file_path: "/project/supabase/migrations/20261127000000_create_notes.sql",
  });
  declined.markDeclined();
  assert.deepEqual(await stop(declined), {});
});
