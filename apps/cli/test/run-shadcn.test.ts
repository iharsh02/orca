import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runShadcnTool } from "../src/tools/run-shadcn.js";
import type { Run } from "../src/utils/run.js";
import type { Plan } from "../src/utils/schema.js";

const plan: Plan = {
  summary: "Add a pricing page",
  files: [],
  packages: [],
  components: ["button", "card"],
  actions: [],
  env: [],
  todo: [],
};

const shadcn = async (
  input: { command: string; items: string[]; query?: string },
  approved: Plan | null = plan,
  setUp = true,
) => {
  const cwd = mkdtempSync(join(tmpdir(), "sprat-test-"));
  mkdirSync(join(cwd, ".git"));
  writeFileSync(join(cwd, "pnpm-lock.yaml"), "");
  if (setUp) writeFileSync(join(cwd, "components.json"), "{}");
  const calls: string[] = [];
  const run: Run = async (command, args) => {
    calls.push(`${command} ${args.join(" ")}`);
    return { ok: true, output: "" };
  };
  await runShadcnTool(cwd, () => approved, run).handler(
    input as Parameters<ReturnType<typeof runShadcnTool>["handler"]>[0],
    {},
  );
  return calls;
};

test("read-only commands run any time with the project's runner", async () => {
  assert.deepEqual(await shadcn({ command: "info", items: [] }, null), [
    "pnpm dlx shadcn@latest info --json",
  ]);
  assert.deepEqual(await shadcn({ command: "docs", items: ["button"] }, null), [
    "pnpm dlx shadcn@latest docs button",
  ]);
});

test("init and add need the approved plan; add needs init and planned components", async () => {
  assert.deepEqual(
    await shadcn({ command: "add", items: ["button", "card"] }),
    ["pnpm dlx shadcn@latest add --yes button card"],
  );
  assert.deepEqual(await shadcn({ command: "add", items: ["dialog"] }), []);
  assert.deepEqual(
    await shadcn({ command: "add", items: ["button"] }, null),
    [],
  );
  assert.deepEqual(await shadcn({ command: "init", items: [] }, null), []);
  assert.deepEqual(await shadcn({ command: "init", items: [] }), [
    "pnpm dlx shadcn@latest init --yes --defaults",
  ]);
  assert.deepEqual(
    await shadcn({ command: "add", items: ["button"] }, plan, false),
    [],
  );
});

test("refuses flags and odd names disguised as items", async () => {
  for (const bad of ["--all", "-o", "../x", "https://evil.example/x.json"]) {
    assert.deepEqual(await shadcn({ command: "add", items: [bad] }), [], bad);
  }
  assert.deepEqual(
    await shadcn({ command: "search", items: [], query: "--registry" }),
    [],
  );
});
