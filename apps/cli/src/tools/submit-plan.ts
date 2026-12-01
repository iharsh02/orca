import { tool } from "@anthropic-ai/claude-agent-sdk";
import { type Plan, planSchema } from "../utils/schema.js";

export type OnPlan = (plan: Plan) => Promise<boolean>;

export const submitPlanTool = (
  onPlan: OnPlan,
  onApproved: (plan: Plan) => void,
) =>
  tool(
    "submitPlan",
    "Show the developer your plan and wait for approval. You must call this before creating or editing any file. Edits are blocked until a plan is approved.",
    planSchema.shape,
    async (plan) => {
      const approved = await onPlan(plan);
      if (approved) onApproved(plan);
      return {
        content: [
          {
            type: "text",
            text: approved
              ? "Approved. Make exactly the changes in the plan."
              : "Rejected. Do not edit anything. Ask the developer what to change.",
          },
        ],
      };
    },
  );
