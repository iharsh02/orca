import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareSkills } from "../src/utils/skills.js";

const home = (skills: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), "sprat-home-"));
  for (const name of skills) {
    mkdirSync(join(dir, ".claude", "skills", name), { recursive: true });
    writeFileSync(join(dir, ".claude", "skills", name, "SKILL.md"), name);
  }
  return dir;
};

const cache = () => mkdtempSync(join(tmpdir(), "sprat-cache-"));

test("wraps installed provider skills into one plugin and skips others", () => {
  const dir = home(["clerk-setup", "clerk-billing", "pdf"]);
  const result = prepareSkills(dir, cache());
  assert.ok(result);
  assert.deepEqual(result.skills, [
    "sprat-skills:clerk-setup",
    "sprat-skills:clerk-billing",
  ]);
  const manifest = JSON.parse(
    readFileSync(join(result.path, ".claude-plugin", "plugin.json"), "utf8"),
  );
  assert.equal(manifest.name, "sprat-skills");
  assert.equal(
    realpathSync(join(result.path, "skills", "clerk-setup")),
    realpathSync(join(dir, ".claude", "skills", "clerk-setup")),
  );
  assert.equal(existsSync(join(result.path, "skills", "pdf")), false);
});

test("loads a skill with shell lines, minus the shell lines", () => {
  const dir = home(["shadcn"]);
  writeFileSync(
    join(dir, ".claude", "skills", "shadcn", "SKILL.md"),
    "---\nname: shadcn\nallowed-tools: Bash(npx shadcn@latest *)\n---\nContext:\n!`npx shadcn@latest info --json`\nUse `h-8!` freely.\n",
  );
  writeFileSync(join(dir, ".claude", "skills", "shadcn", "cli.md"), "cli");
  const result = prepareSkills(dir, cache());
  assert.ok(result);
  const skill = readFileSync(
    join(result.path, "skills", "shadcn", "SKILL.md"),
    "utf8",
  );
  assert.ok(!skill.includes("!`npx"));
  assert.ok(!skill.includes("allowed-tools"));
  assert.ok(skill.includes("Use `h-8!` freely."));
  assert.equal(
    readFileSync(join(result.path, "skills", "shadcn", "cli.md"), "utf8"),
    "cli",
  );
});
