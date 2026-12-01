import assert from "node:assert/strict";
import { test } from "node:test";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { guard } from "../src/utils/guard.js";
import type { Plan } from "../src/utils/schema.js";

const cwd = "/project";

const migration = "mcp__plugin_supabase_supabase__apply_migration";

const plan: Plan = {
  summary: "Add a page",
  files: [{ path: "app/page.tsx", action: "edit", why: "change heading" }],
  packages: [],
  components: [],
  actions: [],
  env: [],
  todo: [],
};

const call = async (
  tool_name: string,
  tool_input: Record<string, unknown>,
  options: {
    plan?: Plan | null;
    allowedMcpTools?: string[];
    approve?: boolean;
    asked?: { title: string; details: string }[];
  } = {},
) => {
  const hook = guard({
    cwd,
    getPlan: () => (options.plan === undefined ? plan : options.plan),
    allowedMcpTools: options.allowedMcpTools ?? [migration],
    approvalTools: [migration],
    onAction: async (action) => {
      options.asked?.push(action);
      return options.approve ?? false;
    },
    readRoots: ["/plugins/clerk-skills"],
  });
  const input = {
    hook_event_name: "PreToolUse",
    tool_name,
    tool_input,
    tool_use_id: "t1",
    session_id: "s1",
    transcript_path: "",
    cwd,
  } as Parameters<HookCallback>[0];
  const output = await hook(input, "t1", {
    signal: new AbortController().signal,
  });
  return "hookSpecificOutput" in output ? output.hookSpecificOutput : undefined;
};

const decide = async (...args: Parameters<typeof call>) => {
  const specific = await call(...args);
  return specific && "permissionDecision" in specific
    ? specific.permissionDecision
    : "pass";
};

test("blocks .env files for every tool, even after approval", async () => {
  assert.equal(
    await decide("Read", { file_path: "/project/.env.local" }),
    "deny",
  );
  assert.equal(await decide("Write", { file_path: ".env.production" }), "deny");
  assert.equal(await decide("Grep", { pattern: "KEY", glob: ".env*" }), "deny");
  assert.equal(await decide("Glob", { pattern: "**/.env" }), "deny");
});

test("a whole-project Grep skips .env files", async () => {
  const specific = await call("Grep", { pattern: "SECRET" });
  assert.ok(specific && "updatedInput" in specific);
  assert.equal(specific.updatedInput?.glob, "!.env*");
});

test("edits need an approved plan and stay inside it", async () => {
  const page = { file_path: "/project/app/page.tsx" };
  assert.equal(await decide("Edit", page, { plan: null }), "deny");
  assert.equal(await decide("Edit", page), "pass");
  assert.equal(await decide("Write", { file_path: "app/other.tsx" }), "deny");
});

test("no reads or edits outside the project, except loaded skills", async () => {
  assert.equal(
    await decide("Read", { file_path: "/home/me/.ssh/id_rsa" }),
    "deny",
  );
  assert.equal(await decide("Glob", { pattern: "/home/**/*.pem" }), "deny");
  assert.equal(await decide("Glob", { pattern: "../../**/*.pem" }), "deny");
  assert.equal(await decide("Glob", { pattern: "app/**/*.tsx" }), "pass");
  assert.equal(await decide("Grep", { pattern: "x", path: "/etc" }), "deny");
  assert.equal(await decide("Write", { file_path: "../other/x.ts" }), "deny");
  assert.equal(
    await decide("Read", { file_path: "/plugins/clerk-skills/SKILL.md" }),
    "pass",
  );
  assert.equal(await decide("Read", { file_path: "app/page.tsx" }), "pass");
});

test("blocks MCP tools that are not on the allowlist", async () => {
  const allowedMcpTools = ["mcp__plugin_supabase_supabase__search_docs"];
  assert.equal(
    await decide(
      "mcp__plugin_supabase_supabase__search_docs",
      {},
      { allowedMcpTools },
    ),
    "pass",
  );
  assert.equal(
    await decide(
      "mcp__plugin_supabase_supabase__execute_sql",
      {},
      { allowedMcpTools },
    ),
    "deny",
  );
  assert.equal(
    await decide("mcp__claude_ai_Gmail__send_message", {}, { allowedMcpTools }),
    "deny",
  );
});

test("account changes need a plan and the developer's yes on the exact SQL", async () => {
  const input = {
    project_id: "abc",
    name: "create_notes",
    query: "create table notes (id uuid);",
  };
  const asked: { title: string; details: string }[] = [];
  assert.equal(await decide(migration, input, { plan: null, asked }), "deny");
  assert.equal(asked.length, 0);

  assert.equal(
    await decide(migration, input, { approve: false, asked }),
    "deny",
  );
  assert.equal(
    await decide(migration, input, { approve: true, asked }),
    "pass",
  );
  assert.equal(asked[0]?.details, "create table notes (id uuid);");
  assert.match(asked[0]?.title ?? "", /create_notes.*abc/);
});
