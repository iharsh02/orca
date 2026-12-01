import { existsSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import { describeAction, type OnAction } from "./actions.js";
import type { Plan } from "./schema.js";

export type GuardOptions = {
  cwd: string;
  getPlan: () => Plan | null;
  allowedMcpTools: string[];
  approvalTools: string[];
  onAction: OnAction;
  readRoots: string[];
};

type ToolInput = {
  file_path?: unknown;
  path?: unknown;
  pattern?: unknown;
  glob?: unknown;
};

const envPattern = /(^|[\\/])\.env(?!\.example$)[^\\/]*$/;

const real = (path: string): string => {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  return parent === path ? path : join(real(parent), basename(path));
};

const isInside = (root: string, path: string) => {
  const rel = relative(real(root), path);
  return !(rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel));
};

const globBase = (pattern: string) => {
  const wildcard = pattern.search(/[*?[{]/);
  return wildcard === -1 ? pattern : dirname(`${pattern.slice(0, wildcard)}x`);
};

const deny = (reason: string) => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse" as const,
    permissionDecision: "deny" as const,
    permissionDecisionReason: reason,
  },
});

const readingTools = new Set(["Read", "Glob", "Grep"]);
const editingTools = new Set(["Edit", "Write"]);

export const guard =
  ({
    cwd,
    getPlan,
    allowedMcpTools,
    approvalTools,
    onAction,
    readRoots,
  }: GuardOptions): HookCallback =>
  async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const tool = input.tool_name;
    const args = input.tool_input as ToolInput;

    if (tool.startsWith("mcp__") && !allowedMcpTools.includes(tool)) {
      return deny("This tool is not enabled in sprat.");
    }

    if (approvalTools.includes(tool)) {
      if (!getPlan()) {
        return deny(
          "Account changes need an approved plan. List this under the plan's actions and call submitPlan.",
        );
      }
      const approved = await onAction(describeAction(tool, input.tool_input));
      return approved
        ? {}
        : deny(
            "The developer declined this account change. Ask what to change.",
          );
    }

    const named = [args.file_path, args.path].filter(
      (value): value is string => typeof value === "string",
    );
    const patterns = [args.pattern, args.glob].filter(
      (value): value is string => typeof value === "string",
    );
    const searchRoot = typeof args.path === "string" ? args.path : ".";
    const targets = [
      ...named.map((path) => resolve(cwd, path)),
      ...(tool === "Glob" && typeof args.pattern === "string"
        ? [resolve(cwd, searchRoot, globBase(args.pattern))]
        : []),
    ].map(real);

    if ([...named, ...patterns].some((value) => envPattern.test(value))) {
      return deny(".env files are off limits. Use .env.example instead.");
    }

    if (readingTools.has(tool)) {
      const allowed = [cwd, ...readRoots];
      const outside = targets.find(
        (path) => !allowed.some((root) => isInside(root, path)),
      );
      if (outside) return deny("You can only read files inside the project.");
    }

    if (editingTools.has(tool)) {
      const plan = getPlan();
      if (!plan) {
        return deny("Call submitPlan and get the developer's approval first.");
      }
      const [target] = targets;
      if (!target || !isInside(cwd, target)) {
        return deny("You can only edit files inside the project.");
      }
      const planned = plan.files.some(
        (file) => real(resolve(cwd, file.path)) === target,
      );
      if (!planned) {
        return deny(
          `${relative(cwd, target)} is not in the approved plan. Submit a new plan to change it.`,
        );
      }
    }

    if (tool === "Grep" && typeof args.glob !== "string") {
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse" as const,
          permissionDecision: "allow" as const,
          updatedInput: { ...(input.tool_input as object), glob: "!.env*" },
        },
      };
    }

    return {};
  };
