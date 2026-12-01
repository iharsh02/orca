import assert from "node:assert/strict";
import { test } from "node:test";
import { submitPlanTool } from "../src/tools/submit-plan.js";
import type { Plan } from "../src/utils/schema.js";

const plan: Plan = {
  summary: "Add an about page",
  files: [{ path: "app/about/page.tsx", action: "create", why: "new route" }],
  packages: [],
  components: [],
  actions: [],
  env: [],
  todo: [],
};

const run = async (answer: boolean) => {
  let approved: Plan | undefined;
  const definition = submitPlanTool(
    async () => answer,
    (received) => {
      approved = received;
    },
  );
  const result = await definition.handler(plan, {});
  const first = result.content[0];
  return { approved, text: first?.type === "text" ? first.text : "" };
};

test("only an approval unlocks edits", async () => {
  const approved = await run(true);
  assert.deepEqual(approved.approved, plan);
  assert.match(approved.text, /^Approved/);

  const rejected = await run(false);
  assert.equal(rejected.approved, undefined);
  assert.match(rejected.text, /^Rejected/);
});

test("waits until the developer answers", async () => {
  let answer: (value: boolean) => void = () => {};
  let settled = false;
  const definition = submitPlanTool(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    () => {},
  );
  const pending = definition.handler(plan, {}).then(() => {
    settled = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(settled, false);
  answer(true);
  await pending;
  assert.equal(settled, true);
});
