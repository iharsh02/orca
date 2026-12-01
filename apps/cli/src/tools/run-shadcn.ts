import { existsSync } from "node:fs";
import { join } from "node:path";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { detectPackageManager, type PackageManager } from "../utils/project.js";
import { type Run, reply, runCommand } from "../utils/run.js";
import { type Plan, shadcnSchema } from "../utils/schema.js";

const noPlan = "Refused: no approved plan. Call submitPlan first.";

const itemName = /^@?[a-z0-9][\w.-]*(\/[a-z0-9][\w.-]*)?$/i;

const runner: Record<PackageManager, [string, string[]]> = {
  npm: ["npx", ["--yes", "shadcn@latest"]],
  pnpm: ["pnpm", ["dlx", "shadcn@latest"]],
  yarn: ["yarn", ["dlx", "shadcn@latest"]],
  bun: ["bunx", ["--bun", "shadcn@latest"]],
};

export const runShadcnTool = (
  cwd: string,
  getPlan: () => Plan | null,
  run: Run = runCommand,
) =>
  tool(
    "runShadcn",
    "Run the shadcn/ui CLI in this project. info, docs, search and view only read. init sets shadcn up and add adds components; both need an approved plan, and add only takes components listed in it.",
    shadcnSchema.shape,
    async ({ command, items, query }) => {
      const invalid = items.filter((item) => !itemName.test(item));
      if (invalid.length > 0) {
        return reply(`Refused: not valid item names: ${invalid.join(", ")}`);
      }
      if (query?.startsWith("-")) {
        return reply("Refused: the search text can't start with a dash.");
      }

      const plan = getPlan();
      let args: string[];
      if (command === "info") {
        args = ["info", "--json"];
      } else if (command === "search") {
        args = ["search", ...items, ...(query ? ["--query", query] : [])];
      } else if (command === "init") {
        if (!plan) return reply(noPlan);
        args = ["init", "--yes", "--defaults"];
      } else if (items.length === 0) {
        return reply(`Refused: ${command} needs at least one item.`);
      } else if (command === "docs" || command === "view") {
        args = [command, ...items];
      } else {
        if (!plan) return reply(noPlan);
        if (!existsSync(join(cwd, "components.json"))) {
          return reply(
            "Refused: shadcn is not set up in this project. Run init first.",
          );
        }
        const unplanned = items.filter(
          (item) => !plan.components.includes(item),
        );
        if (unplanned.length > 0) {
          return reply(
            `Refused: not in the approved plan: ${unplanned.join(", ")}. Submit a new plan to add them.`,
          );
        }
        args = ["add", "--yes", ...items];
      }

      const [bin, prefix] = runner[detectPackageManager(cwd)];
      const result = await run(bin, [...prefix, ...args], cwd);
      const shown = `${bin} ${[...prefix, ...args].join(" ")}`;
      return reply(
        result.ok
          ? `${shown}\n${result.output.slice(-6000)}`
          : `Failed: ${shown}\n${result.output.slice(-3000)}`,
      );
    },
  );
