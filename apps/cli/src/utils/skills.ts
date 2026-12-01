import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { providers } from "./providers.js";

const pluginName = "sprat-skills";

export type SkillsPlugin = { path: string; skills: string[]; roots: string[] };

const defaultCache = () => join(homedir(), ".cache", "sprat");

const shellLine = /(^|\s)!`([^`\n]+)`/gm;

export const withoutShell = (skill: string) =>
  skill
    .replace(/^allowed-tools:.*\n/m, "")
    .replace(
      shellLine,
      "$1(left out: sprat can't run the shell command `$2`; get the same information with sprat's own tools)",
    );

const linkSkill = (source: string, target: string) => {
  const skill = readFileSync(join(source, "SKILL.md"), "utf8");
  if (!skill.match(shellLine)) {
    symlinkSync(source, target);
    return;
  }
  mkdirSync(target);
  for (const entry of readdirSync(source)) {
    if (entry !== "SKILL.md")
      symlinkSync(join(source, entry), join(target, entry));
  }
  writeFileSync(join(target, "SKILL.md"), withoutShell(skill));
};

export const prepareSkills = (
  home = homedir(),
  cache = defaultCache(),
): SkillsPlugin | null => {
  const installed = providers
    .flatMap((provider) => provider.userSkills)
    .filter((name) =>
      existsSync(join(home, ".claude", "skills", name, "SKILL.md")),
    );
  if (installed.length === 0) return null;

  const path = join(cache, "skills-plugin");
  rmSync(path, { recursive: true, force: true });
  mkdirSync(join(path, ".claude-plugin"), { recursive: true });
  mkdirSync(join(path, "skills"));
  writeFileSync(
    join(path, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: pluginName, version: "0.0.0", skills: "./skills/" }),
  );
  const roots = installed.map((name) =>
    realpathSync(join(home, ".claude", "skills", name)),
  );
  installed.forEach((name, index) => {
    linkSkill(roots[index] as string, join(path, "skills", name));
  });

  return {
    path,
    skills: installed.map((name) => `${pluginName}:${name}`),
    roots: [path, ...roots],
  };
};
