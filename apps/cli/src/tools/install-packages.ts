import { tool } from "@anthropic-ai/claude-agent-sdk";
import { detectPackageManager, type PackageManager } from "../utils/project.js";
import { type Run, reply, runCommand } from "../utils/run.js";
import { installSchema, type Plan } from "../utils/schema.js";

const packageName = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~<>=*|-]+)?$/i;

const isValidPackage = (spec: string) => packageName.test(spec);

const baseName = (spec: string) => {
  const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
  return at === -1 ? spec : spec.slice(0, at);
};

const installArgs = (
  manager: PackageManager,
  packages: string[],
  dev: boolean,
) => {
  const verb = manager === "npm" ? "install" : "add";
  const devFlag =
    manager === "npm" || manager === "pnpm" ? "--save-dev" : "--dev";
  return [verb, ...(dev ? [devFlag] : []), ...packages];
};

export const installPackagesTool = (
  cwd: string,
  getPlan: () => Plan | null,
  run: Run = runCommand,
) =>
  tool(
    "installPackages",
    "Install npm packages with the project's own package manager. Only packages listed in the approved plan are allowed.",
    installSchema.shape,
    async ({ packages, dev }) => {
      const plan = getPlan();
      if (!plan) {
        return reply("Refused: no approved plan. Call submitPlan first.");
      }

      const invalid = packages.filter((spec) => !isValidPackage(spec));
      if (invalid.length > 0) {
        return reply(`Refused: not valid package names: ${invalid.join(", ")}`);
      }

      const planned = new Set(plan.packages.map(baseName));
      const unplanned = packages.filter((spec) => !planned.has(baseName(spec)));
      if (unplanned.length > 0) {
        return reply(
          `Refused: not in the approved plan: ${unplanned.join(", ")}. Submit a new plan to add them.`,
        );
      }

      const manager = detectPackageManager(cwd);
      const args = installArgs(manager, packages, dev ?? false);
      const result = await run(manager, args, cwd);
      const command = `${manager} ${args.join(" ")}`;

      return reply(
        result.ok
          ? `Installed with: ${command}`
          : `Install failed: ${command}\n${result.output.slice(-2000)}`,
      );
    },
  );
