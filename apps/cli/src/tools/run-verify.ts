import { existsSync } from "node:fs";
import { join } from "node:path";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import {
  detectPackageManager,
  findBin,
  readScripts,
} from "../utils/project.js";
import { type Run, reply, runCommand } from "../utils/run.js";
import { verifySchema } from "../utils/schema.js";

export type CheckStatus = "pass" | "fail" | "skip";

export type CheckResult = { name: string; status: CheckStatus; detail: string };

const typecheckScripts = ["typecheck", "check-types", "type-check"];

const tail = (output: string) => output.slice(-3000);

export const verify = async (
  cwd: string,
  run: Run = runCommand,
): Promise<CheckResult[]> => {
  const manager = detectPackageManager(cwd);
  const scripts = readScripts(cwd);

  const script = async (name: string, script: string) => {
    const result = await run(manager, ["run", script], cwd);
    return {
      name,
      status: result.ok ? "pass" : "fail",
      detail: result.ok ? "" : tail(result.output),
    } satisfies CheckResult;
  };

  const typecheck = async (): Promise<CheckResult> => {
    const named = typecheckScripts.find((name) => scripts[name]);
    if (named) return script("typecheck", named);

    const tsc = findBin(cwd, "tsc");
    if (!tsc || !existsSync(join(cwd, "tsconfig.json"))) {
      return { name: "typecheck", status: "skip", detail: "no TypeScript" };
    }
    const next = findBin(cwd, "next");
    if (next) {
      const typegen = await run(next, ["typegen"], cwd);
      if (!typegen.ok) {
        return {
          name: "typecheck",
          status: "fail",
          detail: tail(typegen.output),
        };
      }
    }
    const result = await run(tsc, ["--noEmit"], cwd);
    return {
      name: "typecheck",
      status: result.ok ? "pass" : "fail",
      detail: result.ok ? "" : tail(result.output),
    };
  };

  const results: CheckResult[] = [await typecheck()];

  results.push(
    scripts.lint
      ? await script("lint", "lint")
      : { name: "lint", status: "skip", detail: "no lint script" },
  );

  if (!scripts.build) {
    results.push({ name: "build", status: "skip", detail: "no build script" });
  } else if (results[0]?.status === "fail") {
    results.push({ name: "build", status: "skip", detail: "typecheck failed" });
  } else {
    results.push(await script("build", "build"));
  }

  return results;
};

export const formatResults = (results: CheckResult[]) => {
  const lines = results.map((check) =>
    check.status === "fail"
      ? `${check.name}: FAIL\n${check.detail}`
      : `${check.name}: ${check.status}${check.detail ? ` (${check.detail})` : ""}`,
  );
  const failed = results.filter((check) => check.status === "fail").length;
  lines.push(
    failed === 0
      ? "All checks passed."
      : `${failed} check(s) failed. Fix them and call runVerify again.`,
  );
  return lines.join("\n");
};

export const runVerifyTool = (
  cwd: string,
  run: Run = runCommand,
  maxRuns = 3,
) => {
  let runs = 0;
  return tool(
    "runVerify",
    "Run the project's typecheck, lint and build. Call it after editing. If a check fails, fix the cause and call it again.",
    verifySchema.shape,
    async () => {
      if (runs >= maxRuns) {
        return reply(
          `Stop: runVerify already ran ${maxRuns} times. Tell the developer what is still failing.`,
        );
      }
      runs++;
      return reply(formatResults(await verify(cwd, run)));
    },
  );
};
