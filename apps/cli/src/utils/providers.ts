import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { McpServerConfig } from "@anthropic-ai/claude-agent-sdk";

type ProviderBase = {
  name: string;
  offers: string[];
  hint: string;
  setup: string;
  safeTools: string[];
  approvalTools: string[];
  skills: string[];
  userSkills: string[];
};

export type Provider =
  | (ProviderBase & { kind: "plugin"; server: string })
  | (ProviderBase & { kind: "mcp"; host: string })
  | (ProviderBase & { kind: "skills" });

export const providers: Provider[] = [
  {
    name: "supabase",
    kind: "plugin",
    offers: ["auth", "database"],
    server: "plugin_supabase_supabase",
    hint: "Use its search_docs tool and its skills for current setup steps. Set the project up yourself as the Supabase setup steps below describe.",
    setup: "install the Supabase plugin in Claude Code with /plugin",
    safeTools: [
      "search_docs",
      "list_organizations",
      "get_organization",
      "list_projects",
      "get_project",
      "get_project_url",
      "get_publishable_keys",
      "list_tables",
      "list_extensions",
      "list_migrations",
      "list_branches",
      "list_edge_functions",
      "get_edge_function",
      "get_advisors",
      "query_logs",
      "generate_typescript_types",
    ],
    skills: ["supabase:supabase", "supabase:supabase-postgres-best-practices"],
    userSkills: [],
    approvalTools: ["restore_project", "create_project", "apply_migration"],
  },
  {
    name: "clerk",
    kind: "mcp",
    offers: ["auth", "billing"],
    host: "mcp.clerk.com",
    hint: "Use list_clerk_sdk_snippets and clerk_sdk_snippet for current setup code.",
    setup:
      "run `claude mcp add --transport http clerk https://mcp.clerk.com/mcp`, then sign in with /mcp in Claude Code",
    safeTools: [
      "clerk_sdk_snippet",
      "list_clerk_sdk_snippets",
      "whoami",
      "list_applications",
      "get_application",
      "get_instance_config",
      "get_instance_config_schema",
      "list_redirect_urls",
      "list_domains",
      "get_domain_status",
      "get_deploy_oauth_providers",
    ],
    skills: [],
    approvalTools: [],
    userSkills: [
      "clerk",
      "clerk-setup",
      "clerk-nextjs-patterns",
      "clerk-billing",
      "clerk-webhooks",
      "clerk-orgs",
      "clerk-custom-ui",
    ],
  },
  {
    name: "shadcn",
    kind: "skills",
    offers: ["ui"],
    hint: "Use runShadcn: info, docs and search before planning, then init and add for the planned components.",
    setup: "run `npx skills add shadcn/ui`",
    safeTools: [],
    approvalTools: [],
    skills: [],
    userSkills: ["shadcn"],
  },
];

export type Connected = {
  provider: Provider;
  server: string;
  plugin?: string;
  config?: McpServerConfig;
};

const readJson = (path: string) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

const findPlugins = (home: string): Connected[] => {
  const registry = readJson(
    join(home, ".claude", "plugins", "installed_plugins.json"),
  ) as { plugins?: Record<string, { installPath?: string }[]> } | null;

  const found: Connected[] = [];
  for (const [id, installs] of Object.entries(registry?.plugins ?? {})) {
    const provider = providers.find(
      (p) => p.kind === "plugin" && p.name === id.split("@")[0],
    );
    const path = installs.find((install) =>
      install.installPath ? existsSync(install.installPath) : false,
    )?.installPath;
    if (provider?.kind === "plugin" && path) {
      found.push({ provider, server: provider.server, plugin: path });
    }
  }
  return found;
};

type ServerEntry = {
  type?: string;
  url?: string;
  headers?: Record<string, string>;
};

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

const findMcpServers = (home: string): Connected[] => {
  const config = readJson(join(home, ".claude.json")) as {
    mcpServers?: Record<string, ServerEntry>;
    projects?: Record<string, { mcpServers?: Record<string, ServerEntry> }>;
  } | null;

  const entries = [
    ...Object.entries(config?.mcpServers ?? {}),
    ...Object.values(config?.projects ?? {}).flatMap((project) =>
      Object.entries(project.mcpServers ?? {}),
    ),
  ];

  const found: Connected[] = [];
  for (const provider of providers) {
    if (provider.kind !== "mcp") continue;
    const match = entries.find(
      ([, entry]) =>
        (entry.type === "http" || entry.type === "sse") &&
        typeof entry.url === "string" &&
        hostOf(entry.url) === provider.host,
    );
    if (!match) continue;
    const [name, entry] = match;
    found.push({
      provider,
      server: name,
      config: {
        type: entry.type === "sse" ? "sse" : "http",
        url: entry.url as string,
        ...(entry.headers ? { headers: entry.headers } : {}),
      },
    });
  }
  return found;
};

const findSkillProviders = (home: string): Connected[] =>
  providers.flatMap((provider) =>
    provider.kind === "skills" &&
    provider.userSkills.some((name) =>
      existsSync(join(home, ".claude", "skills", name, "SKILL.md")),
    )
      ? [{ provider, server: "" }]
      : [],
  );

export const findProviders = (home = homedir()): Connected[] => [
  ...findPlugins(home),
  ...findMcpServers(home),
  ...findSkillProviders(home),
];

const fullName = (connected: Connected, tool: string) =>
  `mcp__${connected.server.replace(/[^a-zA-Z0-9_-]/g, "_")}__${tool}`;

export const toolNames = (connected: Connected) =>
  [...connected.provider.safeTools, ...connected.provider.approvalTools].map(
    (tool) => fullName(connected, tool),
  );

export const approvalToolNames = (connected: Connected) =>
  connected.provider.approvalTools.map((tool) => fullName(connected, tool));
