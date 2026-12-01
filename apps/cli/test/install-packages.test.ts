import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { installPackagesTool } from "../src/tools/install-packages.js";
import { detectPackageManager } from "../src/utils/project.js";
import type { Run } from "../src/utils/run.js";
import type { Plan } from "../src/utils/schema.js";

const project = (lockfile?: string) => {
  const dir = mkdtempSync(join(tmpdir(), "sprat-test-"));
  mkdirSync(join(dir, ".git"));
  if (lockfile) writeFileSync(join(dir, lockfile), "");
  return dir;
};

const plan: Plan = {
  summary: "Add Clerk",
  files: [],
  packages: ["@clerk/nextjs", "zod@^4"],
  components: [],
  actions: [],
  env: [],
  todo: [],
};

const install = async (packages: string[], approved: Plan | null = plan) => {
  const calls: { command: string; args: string[] }[] = [];
  const run: Run = async (command, args) => {
    calls.push({ command, args });
    return { ok: true, output: "" };
  };
  const definition = installPackagesTool(
    project("pnpm-lock.yaml"),
    () => approved,
    run,
  );
  await definition.handler({ packages }, {});
  return calls;
};

test("finds the package manager from a monorepo root, but not past git", () => {
  const app = join(project("pnpm-lock.yaml"), "apps", "web");
  mkdirSync(app, { recursive: true });
  assert.equal(detectPackageManager(app), "pnpm");

  const outside = mkdtempSync(join(tmpdir(), "sprat-test-"));
  writeFileSync(join(outside, "yarn.lock"), "");
  const repo = join(outside, "repo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  assert.equal(detectPackageManager(repo), "npm");
});

test("installs planned packages with the project's package manager", async () => {
  assert.deepEqual(await install(["@clerk/nextjs", "zod@^4.6.0"]), [
    { command: "pnpm", args: ["add", "@clerk/nextjs", "zod@^4.6.0"] },
  ]);
});

test("installs nothing without a plan, outside the plan, or for disguised flags", async () => {
  assert.deepEqual(await install(["@clerk/nextjs"], null), []);
  assert.deepEqual(await install(["@clerk/nextjs", "left-pad"]), []);
  for (const bad of ["-g", "--registry=http://evil", "zod;rm -rf ~", "../x"]) {
    assert.deepEqual(await install([bad]), [], bad);
  }
});
