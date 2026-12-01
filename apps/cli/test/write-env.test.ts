import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { writeEnvTool } from "../src/tools/write-env.js";
import type { Plan } from "../src/utils/schema.js";

const plan: Plan = {
  summary: "Supabase",
  files: [],
  packages: [],
  components: [],
  actions: [],
  env: ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"],
  todo: [],
};

const write = async (
  values: { name: string; value: string }[],
  options: { plan?: Plan | null; existing?: string } = {},
) => {
  const cwd = mkdtempSync(join(tmpdir(), "sprat-test-"));
  writeFileSync(join(cwd, ".gitignore"), ".env*\n");
  if (options.existing)
    writeFileSync(join(cwd, ".env.local"), options.existing);
  const result = await writeEnvTool(cwd, () =>
    options.plan === undefined ? plan : options.plan,
  ).handler({ values }, {});
  const first = result.content[0];
  let file = "";
  try {
    file = readFileSync(join(cwd, ".env.local"), "utf8");
  } catch {}
  return { text: first?.type === "text" ? first.text : "", file };
};

test("writes public values into .env.local and keeps the developer's other lines", async () => {
  const { text, file } = await write(
    [
      { name: "NEXT_PUBLIC_SUPABASE_URL", value: "https://abc.supabase.co" },
      {
        name: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        value: "sb_publishable_x",
      },
    ],
    {
      existing: "CLERK_SECRET_KEY=sk_test_keep\nNEXT_PUBLIC_SUPABASE_URL=old\n",
    },
  );
  assert.equal(
    file,
    "CLERK_SECRET_KEY=sk_test_keep\nNEXT_PUBLIC_SUPABASE_URL=https://abc.supabase.co\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_x\n",
  );
  assert.ok(!text.includes("sk_test_keep"));
  assert.ok(!text.includes("sb_publishable_x"));
});

test("refuses secrets, non-public names, unplanned names and no plan", async () => {
  const serviceRole = `x.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.y`;
  for (const values of [
    [{ name: "NEXT_PUBLIC_SUPABASE_URL", value: "sb_secret_abc" }],
    [{ name: "NEXT_PUBLIC_SUPABASE_URL", value: serviceRole }],
    [{ name: "CLERK_SECRET_KEY", value: "sk_test_abc" }],
    [{ name: "NEXT_PUBLIC_OTHER", value: "x" }],
    [{ name: "NEXT_PUBLIC_SUPABASE_URL", value: "a\nEVIL=1" }],
  ]) {
    const { text, file } = await write(values);
    assert.match(text, /^Refused/, JSON.stringify(values));
    assert.equal(file, "");
  }
  const { text } = await write(
    [{ name: "NEXT_PUBLIC_SUPABASE_URL", value: "https://abc.supabase.co" }],
    { plan: null },
  );
  assert.match(text, /no approved plan/);
});
