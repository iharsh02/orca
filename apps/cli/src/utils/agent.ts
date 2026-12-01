import {
  createSdkMcpServer,
  type Options,
  query,
} from "@anthropic-ai/claude-agent-sdk";
import { installPackagesTool } from "../tools/install-packages.js";
import { runShadcnTool } from "../tools/run-shadcn.js";
import { runVerifyTool } from "../tools/run-verify.js";
import { type OnPlan, submitPlanTool } from "../tools/submit-plan.js";
import { writeEnvTool } from "../tools/write-env.js";
import type { OnAction } from "./actions.js";
import { guard } from "./guard.js";
import { describeProject } from "./project.js";
import { buildSystemPrompt } from "./prompt.js";
import { approvalToolNames, findProviders, toolNames } from "./providers.js";
import type { Plan } from "./schema.js";
import { setupTracker } from "./setup.js";
import { prepareSkills } from "./skills.js";

export const model = "claude-opus-5-5";

export type ProviderStatus = { name: string; status: string };

export function agentOptions(
  cwd: string,
  sessionId: string | undefined,
  onPlan: OnPlan,
  onAction: OnAction,
): Options {
  let approvedPlan: Plan | null = null;
  const setup = setupTracker(() => approvedPlan);
  const onTrackedAction: OnAction = async (action) => {
    const approved = await onAction(action);
    if (!approved) setup.markDeclined();
    return approved;
  };

  const tools = [
    submitPlanTool(onPlan, (plan) => {
      approvedPlan = plan;
    }),
    installPackagesTool(cwd, () => approvedPlan),
    runShadcnTool(cwd, () => approvedPlan),
    writeEnvTool(cwd, () => approvedPlan),
    runVerifyTool(cwd),
  ];
  const sprat = createSdkMcpServer({ name: "sprat", alwaysLoad: true, tools });
  const spratTools = tools.map((tool) => `mcp__sprat__${tool.name}`);

  const connected = findProviders();
  const mcpTools = [...spratTools, ...connected.flatMap(toolNames)];
  const userSkills = prepareSkills();
  const providerServers = Object.fromEntries(
    connected.flatMap(({ server, config }) =>
      config ? [[server, config]] : [],
    ),
  );

  return {
    systemPrompt: buildSystemPrompt({
      cwd,
      project: describeProject(cwd),
      connected,
      skills: [
        ...connected.flatMap(({ provider }) => provider.skills),
        ...(userSkills?.skills ?? []),
      ],
      approvalTools: connected.flatMap(approvalToolNames),
    }),
    settingSources: [],
    settings: { disableClaudeAiConnectors: true },
    plugins: [
      ...connected.flatMap(({ plugin }) =>
        plugin ? [{ type: "local" as const, path: plugin }] : [],
      ),
      ...(userSkills
        ? [{ type: "local" as const, path: userSkills.path }]
        : []),
    ],
    skills: [
      ...connected.flatMap(({ provider }) => provider.skills),
      ...(userSkills?.skills ?? []),
    ],
    tools: ["Read", "Glob", "Grep", "Edit", "Write", "Skill"],
    allowedTools: [
      "Read",
      "Glob",
      "Grep",
      "Edit",
      "Write",
      "Skill",
      ...mcpTools,
    ],
    mcpServers: { ...providerServers, sprat },
    hooks: {
      PreToolUse: [
        {
          timeout: 24 * 60 * 60,
          onFailure: "block",
          hooks: [
            guard({
              cwd,
              getPlan: () => approvedPlan,
              allowedMcpTools: mcpTools,
              approvalTools: connected.flatMap(approvalToolNames),
              onAction: onTrackedAction,
              readRoots: [
                ...connected.flatMap(({ plugin }) => (plugin ? [plugin] : [])),
                ...(userSkills?.roots ?? []),
              ],
            }),
          ],
        },
      ],
      PostToolUse: [{ hooks: [setup.observe] }],
      Stop: [{ hooks: [setup.beforeStop] }],
    },
    cwd,
    model,
    ...(sessionId ? { resume: sessionId } : {}),
  };
}

export function ask(
  prompt: string,
  sessionId: string | undefined,
  onPlan: OnPlan,
  onAction: OnAction,
) {
  return query({
    prompt,
    options: agentOptions(process.cwd(), sessionId, onPlan, onAction),
  });
}

async function* noPrompt(): AsyncGenerator<never> {
  await new Promise(() => {});
}

export async function checkProviders(): Promise<ProviderStatus[]> {
  const check = query({
    prompt: noPrompt(),
    options: agentOptions(
      process.cwd(),
      undefined,
      async () => false,
      async () => false,
    ),
  });
  const providers = findProviders();
  const skillOnly = providers
    .filter(({ provider }) => provider.kind === "skills")
    .map(({ provider }) => ({ name: provider.name, status: "connected" }));
  const expected = providers.length - skillOnly.length;
  try {
    const deadline = Date.now() + 20_000;
    while (true) {
      const servers = (await check.mcpServerStatus()).filter(
        (server) => server.name !== "sprat",
      );
      const settled =
        servers.length >= expected &&
        servers.every((server) => server.status !== "pending");
      if (settled || Date.now() > deadline) {
        return [
          ...servers.map((server) => ({
            name: server.name.split(":").pop() ?? server.name,
            status: server.status,
          })),
          ...skillOnly,
        ];
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    check.close();
  }
}
