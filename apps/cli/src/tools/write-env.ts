import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { reply } from "../utils/run.js";
import { envSchema, type Plan } from "../utils/schema.js";

const publicName = /^NEXT_PUBLIC_[A-Z0-9_]+$/;

const secretLooking = (value: string) => {
  if (/^(sk_|sb_secret_|whsec_|rk_)|-----BEGIN/.test(value)) return true;
  const [, payload] = value.split(".");
  if (!payload) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    return claims?.role === "service_role";
  } catch {
    return false;
  }
};

const ignoredByGit = (cwd: string) => {
  const gitignore = join(cwd, ".gitignore");
  if (!existsSync(gitignore)) return false;
  return readFileSync(gitignore, "utf8")
    .split("\n")
    .some((line) =>
      [".env*", ".env.local", ".env*.local"].includes(line.trim()),
    );
};

export const writeEnvTool = (cwd: string, getPlan: () => Plan | null) =>
  tool(
    "writeEnv",
    "Write public NEXT_PUBLIC_* values, such as a Supabase URL or publishable key, into .env.local. Only names listed in the approved plan's env. Secret keys are refused; they go in the developer's todo.",
    envSchema.shape,
    async ({ values }) => {
      const plan = getPlan();
      if (!plan) {
        return reply("Refused: no approved plan. Call submitPlan first.");
      }
      const problems = values.flatMap(({ name, value }) => {
        if (!publicName.test(name))
          return [`${name} is not a NEXT_PUBLIC_ name`];
        if (!plan.env.includes(name))
          return [`${name} is not in the plan's env`];
        if (/[\r\n]/.test(value) || value.length > 2000) {
          return [`${name} has an invalid value`];
        }
        if (secretLooking(value)) return [`${name} looks like a secret key`];
        return [];
      });
      if (problems.length > 0) return reply(`Refused: ${problems.join("; ")}.`);

      const file = join(cwd, ".env.local");
      const lines = existsSync(file)
        ? readFileSync(file, "utf8").replace(/\n+$/, "").split("\n")
        : [];
      for (const { name, value } of values) {
        const index = lines.findIndex((line) => line.startsWith(`${name}=`));
        if (index === -1) lines.push(`${name}=${value}`);
        else lines[index] = `${name}=${value}`;
      }
      writeFileSync(file, `${lines.filter(Boolean).join("\n")}\n`);

      const written = `Wrote ${values.map((v) => v.name).join(", ")} to .env.local.`;
      return reply(
        ignoredByGit(cwd)
          ? written
          : `${written} Warning: .gitignore does not ignore .env.local; add it to the plan.`,
      );
    },
  );
