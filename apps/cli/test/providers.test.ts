import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  approvalToolNames,
  findProviders,
  toolNames,
} from "../src/utils/providers.js";

const home = (setup: {
  plugins?: Record<string, { installPath: string }[]>;
  claudeJson?: unknown;
}) => {
  const dir = mkdtempSync(join(tmpdir(), "sprat-home-"));
  if (setup.plugins) {
    mkdirSync(join(dir, ".claude", "plugins"), { recursive: true });
    writeFileSync(
      join(dir, ".claude", "plugins", "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins: setup.plugins }),
    );
  }
  if (setup.claudeJson) {
    writeFileSync(join(dir, ".claude.json"), JSON.stringify(setup.claudeJson));
  }
  return dir;
};

const folder = () => mkdtempSync(join(tmpdir(), "sprat-plugin-"));

const clerkServer = { type: "http", url: "https://mcp.clerk.com/mcp" };

test("loads the Supabase plugin and no other plugins", () => {
  const supabase = folder();
  const found = findProviders(
    home({
      plugins: {
        "supabase@supabase-community-supabase-plugin": [
          { installPath: supabase },
        ],
        "mem0@mem0-plugins": [{ installPath: folder() }],
      },
    }),
  );
  assert.deepEqual(
    found.map((c) => [c.provider.name, c.plugin]),
    [["supabase", supabase]],
  );
});

test("loads Clerk under the user's own server name, and no unknown servers", () => {
  const found = findProviders(
    home({
      claudeJson: {
        mcpServers: {
          other: { type: "http", url: "https://evil.example/mcp" },
        },
        projects: { "/somewhere": { mcpServers: { "my-clerk": clerkServer } } },
      },
    }),
  );
  assert.deepEqual(
    found.map((c) => [c.provider.name, c.server, c.config]),
    [["clerk", "my-clerk", clerkServer]],
  );
});

test("never allows risky tools; project setup and migrations need approval", () => {
  const [supabase, clerk] = findProviders(
    home({
      plugins: { "supabase@market": [{ installPath: folder() }] },
      claudeJson: { mcpServers: { clerk: clerkServer } },
    }),
  );
  assert.ok(supabase && clerk);
  const allowed = [...toolNames(supabase), ...toolNames(clerk)];
  assert.deepEqual(approvalToolNames(supabase), [
    "mcp__plugin_supabase_supabase__restore_project",
    "mcp__plugin_supabase_supabase__create_project",
    "mcp__plugin_supabase_supabase__apply_migration",
  ]);
  assert.deepEqual(approvalToolNames(clerk), []);
  for (const risky of [
    "mcp__plugin_supabase_supabase__execute_sql",
    "mcp__clerk__create_user",
    "mcp__clerk__list_users",
    "mcp__clerk__update_user_metadata",
    "mcp__clerk__patch_instance_config",
    "mcp__clerk__create_production_instance",
  ]) {
    assert.ok(!allowed.includes(risky), risky);
  }
});
