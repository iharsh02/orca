import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runVerifyTool, verify } from "../src/tools/run-verify.js";
import type { Run } from "../src/utils/run.js";

const project = (scripts: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "sprat-test-"));
  mkdirSync(join(dir, ".git"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts }));
  writeFileSync(join(dir, "pnpm-lock.yaml"), "");
  return dir;
};

const fakeRun = (failing: string[] = []) => {
  const calls: string[] = [];
  const run: Run = async (command, args) => {
    const call = `${command} ${args.join(" ")}`;
    calls.push(call);
    const ok = !failing.some((script) => call.endsWith(script));
    return { ok, output: ok ? "" : `error in ${call}` };
  };
  return { run, calls };
};

const scripts = { "check-types": "tsc", lint: "eslint", build: "next build" };

test("runs the project's own typecheck, lint and build scripts", async () => {
  const { run, calls } = fakeRun();
  const results = await verify(project(scripts), run);
  assert.deepEqual(calls, [
    "pnpm run check-types",
    "pnpm run lint",
    "pnpm run build",
  ]);
  assert.deepEqual(
    results.map((check) => check.status),
    ["pass", "pass", "pass"],
  );
});

test("skips the build when typecheck fails, and returns the error", async () => {
  const { run, calls } = fakeRun(["check-types"]);
  const results = await verify(project(scripts), run);
  assert.equal(calls.includes("pnpm run build"), false);
  assert.equal(results[0]?.status, "fail");
  assert.match(results[0]?.detail ?? "", /error in pnpm run check-types/);
  assert.equal(results[2]?.status, "skip");
});

test("stops after three runs so the agent cannot loop forever", async () => {
  const { run } = fakeRun();
  const definition = runVerifyTool(project(scripts), run);
  const texts: string[] = [];
  for (let i = 0; i < 4; i++) {
    const result = await definition.handler({}, {});
    const first = result.content[0];
    texts.push(first?.type === "text" ? first.text : "");
  }
  assert.match(texts[2] ?? "", /All checks passed/);
  assert.match(texts[3] ?? "", /^Stop/);
});
