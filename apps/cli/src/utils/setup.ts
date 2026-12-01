import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { Plan } from "./schema.js";

const migrationFile = /supabase[\\/]migrations[\\/]\d+_([\w-]+)\.sql$/;

const supabaseEnv = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
];

export const setupTracker = (getPlan: () => Plan | null) => {
  const written = new Set<string>();
  const applied = new Set<string>();
  let envWritten = false;
  let declined = false;

  const observe: HookCallback = async (input) => {
    if (input.hook_event_name !== "PostToolUse") return {};
    const args = (input.tool_input ?? {}) as {
      file_path?: unknown;
      name?: unknown;
    };
    if (
      (input.tool_name === "Write" || input.tool_name === "Edit") &&
      typeof args.file_path === "string"
    ) {
      const match = args.file_path.match(migrationFile);
      if (match?.[1]) written.add(match[1]);
    }
    if (
      input.tool_name.endsWith("__apply_migration") &&
      typeof args.name === "string"
    ) {
      applied.add(args.name);
    }
    if (input.tool_name === "mcp__sprat__writeEnv") envWritten = true;
    return {};
  };

  const unfinished = () => {
    const missing = [...written].filter((name) => !applied.has(name));
    const envMissing = supabaseEnv.filter((name) =>
      getPlan()?.env.includes(name),
    );
    return [
      ...(missing.length > 0
        ? [
            `These migrations are written but not applied to the linked Supabase project: ${missing.join(", ")}. Apply each with apply_migration (the developer approves the SQL).`,
          ]
        : []),
      ...(envMissing.length > 0 && !envWritten
        ? [
            `${envMissing.join(" and ")} are in the plan but not written. Fetch them with get_project_url and get_publishable_keys and write them with writeEnv.`,
          ]
        : []),
    ];
  };

  const beforeStop: HookCallback = async (input) => {
    if (
      input.hook_event_name !== "Stop" ||
      input.stop_hook_active ||
      declined
    ) {
      return {};
    }
    const steps = unfinished();
    return steps.length === 0
      ? {}
      : {
          decision: "block" as const,
          reason: `Finish the Supabase setup before handing over. ${steps.join(" ")} Move a step to the developer's todo only if a call fails or the developer declines it.`,
        };
  };

  return {
    observe,
    beforeStop,
    markDeclined: () => {
      declined = true;
    },
    unfinished,
  };
};
